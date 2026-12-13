use crate::models::{
    CachedRepo, CachedStarred, GitHubCache, GitHubRepo, RepoSummary, Settings, SettingsPatch,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn read_json<T: DeserializeOwned + Default>(path: &Path) -> T {
    let Ok(contents) = fs::read_to_string(path) else {
        return T::default();
    };
    match serde_json::from_str(&contents) {
        Ok(value) => value,
        Err(_) => {
            let backup = path.with_extension("corrupt.json");
            let _ = fs::rename(path, backup);
            T::default()
        }
    }
}

/// Writes JSON through a uniquely named temporary file and an atomic rename,
/// so readers never observe a missing or partially written file.
fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let serialized = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "data".to_string());
    let temporary = path.with_file_name(format!(
        ".{file_name}.{}.{}.tmp",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::write(&temporary, serialized).map_err(|error| error.to_string())?;
    fs::rename(&temporary, path).map_err(|error| {
        let _ = fs::remove_file(&temporary);
        error.to_string()
    })
}

fn path_is_within(path: &str, root: &str) -> bool {
    let root = root.trim_end_matches(['/', '\\']);
    path == root
        || path
            .strip_prefix(root)
            .is_some_and(|rest| rest.starts_with(['/', '\\']))
}

pub struct Store {
    settings: Mutex<Settings>,
    tags: Mutex<HashMap<String, Vec<String>>>,
    cache: Mutex<GitHubCache>,
    library: Mutex<HashMap<String, RepoSummary>>,
    settings_path: PathBuf,
    tags_path: PathBuf,
    cache_path: PathBuf,
    library_path: PathBuf,
    pub readmes_dir: PathBuf,
}

impl Store {
    pub fn load(data_dir: PathBuf) -> Self {
        let settings_path = data_dir.join("settings.json");
        let tags_path = data_dir.join("tags.json");
        let cache_path = data_dir.join("github_cache.json");
        let library_path = data_dir.join("library.json");
        let readmes_dir = data_dir.join("readmes");
        let _ = fs::create_dir_all(&readmes_dir);
        let library: Vec<RepoSummary> = read_json(&library_path);
        Self {
            settings: Mutex::new(read_json(&settings_path)),
            tags: Mutex::new(read_json(&tags_path)),
            cache: Mutex::new(read_json(&cache_path)),
            library: Mutex::new(
                library
                    .into_iter()
                    .map(|repo| (repo.id.clone(), repo))
                    .collect(),
            ),
            settings_path,
            tags_path,
            cache_path,
            library_path,
            readmes_dir,
        }
    }

    pub fn settings(&self) -> Settings {
        lock(&self.settings).clone()
    }

    pub fn update_settings<F>(&self, update: F) -> Result<Settings, String>
    where
        F: FnOnce(&mut Settings),
    {
        let mut current = lock(&self.settings);
        update(&mut current);
        write_json(&self.settings_path, &*current)?;
        Ok(current.clone())
    }

    pub fn patch_settings(&self, patch: SettingsPatch) -> Result<Settings, String> {
        self.update_settings(|settings| patch.apply(settings))
    }

    pub fn all_tags_map(&self) -> HashMap<String, Vec<String>> {
        lock(&self.tags).clone()
    }

    pub fn set_tags(&self, path: String, tags: Vec<String>) -> Result<(), String> {
        let mut all = lock(&self.tags);
        if tags.is_empty() {
            all.remove(&path);
        } else {
            all.insert(path.clone(), tags.clone());
        }
        write_json(&self.tags_path, &*all)?;
        drop(all);
        if let Some(repo) = lock(&self.library).get_mut(&path) {
            repo.tags = tags;
        }
        Ok(())
    }

    pub fn cached_repo(&self, full_name: &str) -> Option<CachedRepo> {
        lock(&self.cache)
            .repos
            .get(&full_name.to_lowercase())
            .cloned()
    }

    pub fn cached_repo_map(&self) -> HashMap<String, GitHubRepo> {
        lock(&self.cache)
            .repos
            .iter()
            .map(|(key, value)| (key.clone(), value.repo.clone()))
            .collect()
    }

    /// Records a repository in the GitHub cache. With `persist` false the
    /// change stays in memory until [`Store::flush_github_cache`], so a batch
    /// of lookups writes the cache file once instead of once per repository.
    pub fn put_cached_repo(
        &self,
        repo: GitHubRepo,
        etag: Option<String>,
        persist: bool,
    ) -> Result<(), String> {
        let mut cache = lock(&self.cache);
        cache.repos.insert(
            repo.full_name.to_lowercase(),
            CachedRepo {
                repo,
                fetched_at: now_secs(),
                etag,
            },
        );
        if persist {
            write_json(&self.cache_path, &*cache)
        } else {
            Ok(())
        }
    }

    pub fn flush_github_cache(&self) -> Result<(), String> {
        let cache = lock(&self.cache);
        write_json(&self.cache_path, &*cache)
    }

    pub fn cached_starred(&self) -> Option<CachedStarred> {
        lock(&self.cache).starred.clone()
    }

    pub fn put_cached_starred(&self, repos: Vec<GitHubRepo>) -> Result<(), String> {
        let mut cache = lock(&self.cache);
        cache.starred = Some(CachedStarred {
            repos,
            fetched_at: now_secs(),
        });
        write_json(&self.cache_path, &*cache)
    }

    pub fn starred_names(&self) -> HashSet<String> {
        lock(&self.cache)
            .starred
            .as_ref()
            .map(|starred| {
                starred
                    .repos
                    .iter()
                    .map(|repo| repo.full_name.to_lowercase())
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn clear_github_cache(&self) -> Result<(), String> {
        {
            let mut cache = lock(&self.cache);
            *cache = GitHubCache::default();
            write_json(&self.cache_path, &*cache)?;
        }
        let _ = fs::remove_dir_all(&self.readmes_dir);
        fs::create_dir_all(&self.readmes_dir).map_err(|error| error.to_string())
    }

    pub fn readme_path(&self, owner: &str, repo: &str) -> PathBuf {
        let safe: String = format!("{owner}__{repo}")
            .chars()
            .map(|character| {
                if character.is_ascii_alphanumeric()
                    || character == '-'
                    || character == '_'
                    || character == '.'
                {
                    character
                } else {
                    '_'
                }
            })
            .collect();
        self.readmes_dir.join(format!("{safe}.md"))
    }

    /// Returns the last scanned summaries for repositories under `roots`,
    /// with tags and GitHub data refreshed from the current stores.
    pub fn cached_library(&self, roots: &[String]) -> Vec<RepoSummary> {
        let tags = self.all_tags_map();
        let starred = self.starred_names();
        let github = self.cached_repo_map();
        let mut repos: Vec<RepoSummary> = lock(&self.library)
            .values()
            .filter(|repo| roots.iter().any(|root| path_is_within(&repo.path, root)))
            .cloned()
            .collect();
        for repo in &mut repos {
            repo.tags = tags.get(&repo.path).cloned().unwrap_or_default();
            let full_name = repo
                .remote
                .as_ref()
                .and_then(|remote| remote.full_name())
                .map(|name| name.to_lowercase());
            if let Some(full_name) = full_name {
                repo.is_starred = starred.contains(&full_name);
                if let Some(cached) = github.get(&full_name) {
                    repo.stars = Some(cached.stargazers_count);
                    repo.github = Some(cached.clone());
                }
            }
        }
        repos.sort_by(|left, right| left.path.cmp(&right.path));
        repos
    }

    /// Replaces the cached summaries under `roots` with a fresh scan of them.
    pub fn replace_library(&self, roots: &[String], repos: &[RepoSummary]) -> Result<(), String> {
        let mut library = lock(&self.library);
        library.retain(|path, _| !roots.iter().any(|root| path_is_within(path, root)));
        for repo in repos {
            library.insert(repo.id.clone(), repo.clone());
        }
        let mut snapshot: Vec<&RepoSummary> = library.values().collect();
        snapshot.sort_by(|left, right| left.path.cmp(&right.path));
        write_json(&self.library_path, &snapshot)
    }

    /// Updates individual cached summaries without touching the rest.
    pub fn update_library(&self, repos: &[RepoSummary]) -> Result<(), String> {
        let mut library = lock(&self.library);
        for repo in repos {
            library.insert(repo.id.clone(), repo.clone());
        }
        let mut snapshot: Vec<&RepoSummary> = library.values().collect();
        snapshot.sort_by(|left, right| left.path.cmp(&right.path));
        write_json(&self.library_path, &snapshot)
    }

    /// Drops cached summaries that are not under any remembered folder.
    pub fn prune_library(&self, keep_roots: &[String]) -> Result<(), String> {
        let mut library = lock(&self.library);
        let before = library.len();
        library.retain(|path, _| keep_roots.iter().any(|root| path_is_within(path, root)));
        if library.len() == before {
            return Ok(());
        }
        let mut snapshot: Vec<&RepoSummary> = library.values().collect();
        snapshot.sort_by(|left, right| left.path.cmp(&right.path));
        write_json(&self.library_path, &snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store(name: &str) -> (Store, PathBuf) {
        let directory =
            std::env::temp_dir().join(format!("staring-store-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        (Store::load(directory.clone()), directory)
    }

    fn summary(path: &str) -> RepoSummary {
        RepoSummary {
            id: path.to_string(),
            path: path.to_string(),
            name: path.rsplit('/').next().unwrap().to_string(),
            ..RepoSummary::default()
        }
    }

    #[test]
    fn root_matching_respects_path_boundaries() {
        assert!(path_is_within("/work/app", "/work"));
        assert!(path_is_within("/work/app", "/work/"));
        assert!(path_is_within("/work", "/work"));
        assert!(!path_is_within("/workshop/app", "/work"));
    }

    #[test]
    fn library_cache_replaces_only_scanned_roots_and_survives_reload() {
        let (store, directory) = temp_store("library");
        store
            .replace_library(
                &["/a".to_string(), "/b".to_string()],
                &[summary("/a/one"), summary("/a/two"), summary("/b/three")],
            )
            .unwrap();
        store
            .replace_library(&["/a".to_string()], &[summary("/a/one")])
            .unwrap();
        store
            .set_tags("/a/one".to_string(), vec!["kept".to_string()])
            .unwrap();

        let reloaded = Store::load(directory.clone());
        let all = reloaded.cached_library(&["/a".to_string(), "/b".to_string()]);
        let paths: Vec<&str> = all.iter().map(|repo| repo.path.as_str()).collect();
        assert_eq!(paths, vec!["/a/one", "/b/three"]);
        assert_eq!(all[0].tags, vec!["kept".to_string()]);
        assert_eq!(reloaded.cached_library(&["/b".to_string()]).len(), 1);

        reloaded.prune_library(&["/b".to_string()]).unwrap();
        assert!(
            Store::load(directory.clone())
                .cached_library(&["/a".to_string()])
                .is_empty()
        );
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn settings_patch_leaves_unrelated_fields_alone() {
        let (store, directory) = temp_store("settings");
        store
            .update_settings(|settings| {
                settings.recent_roots = vec!["/work".to_string()];
                settings.github_token = Some("secret".to_string());
            })
            .unwrap();
        let patch: SettingsPatch = serde_json::from_str(r#"{"sort":"stars"}"#).unwrap();
        let settings = store.patch_settings(patch).unwrap();
        assert_eq!(settings.sort, "stars");
        assert_eq!(settings.recent_roots, vec!["/work".to_string()]);
        assert_eq!(settings.github_token.as_deref(), Some("secret"));

        let clear: SettingsPatch = serde_json::from_str(r#"{"githubToken":null}"#).unwrap();
        assert_eq!(store.patch_settings(clear).unwrap().github_token, None);
        let _ = fs::remove_dir_all(&directory);
    }
}
