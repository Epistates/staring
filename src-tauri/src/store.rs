use crate::models::{CachedRepo, CachedStarred, GitHubCache, GitHubRepo, Settings};
use serde::Serialize;
use serde::de::DeserializeOwned;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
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

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let serialized = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("tmp");
    fs::write(&temporary, serialized).map_err(|error| error.to_string())?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&temporary, path).map_err(|error| error.to_string())
}

pub struct Store {
    settings: Mutex<Settings>,
    tags: Mutex<HashMap<String, Vec<String>>>,
    cache: Mutex<GitHubCache>,
    settings_path: PathBuf,
    tags_path: PathBuf,
    cache_path: PathBuf,
    pub readmes_dir: PathBuf,
}

impl Store {
    pub fn load(data_dir: PathBuf) -> Self {
        let settings_path = data_dir.join("settings.json");
        let tags_path = data_dir.join("tags.json");
        let cache_path = data_dir.join("github_cache.json");
        let readmes_dir = data_dir.join("readmes");
        let _ = fs::create_dir_all(&readmes_dir);
        Self {
            settings: Mutex::new(read_json(&settings_path)),
            tags: Mutex::new(read_json(&tags_path)),
            cache: Mutex::new(read_json(&cache_path)),
            settings_path,
            tags_path,
            cache_path,
            readmes_dir,
        }
    }

    pub fn settings(&self) -> Settings {
        lock(&self.settings).clone()
    }

    pub fn save_settings(&self, settings: Settings) -> Result<(), String> {
        let mut current = lock(&self.settings);
        *current = settings;
        write_json(&self.settings_path, &*current)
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

    pub fn tags_for(&self, path: &str) -> Vec<String> {
        lock(&self.tags).get(path).cloned().unwrap_or_default()
    }

    pub fn all_tags_map(&self) -> HashMap<String, Vec<String>> {
        lock(&self.tags).clone()
    }

    pub fn set_tags(&self, path: String, tags: Vec<String>) -> Result<(), String> {
        let mut all = lock(&self.tags);
        if tags.is_empty() {
            all.remove(&path);
        } else {
            all.insert(path, tags);
        }
        write_json(&self.tags_path, &*all)
    }

    pub fn all_tags(&self) -> Vec<String> {
        let mut tags: Vec<String> = lock(&self.tags)
            .values()
            .flatten()
            .cloned()
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        tags.sort();
        tags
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

    pub fn put_cached_repo(&self, repo: GitHubRepo, etag: Option<String>) -> Result<(), String> {
        let mut cache = lock(&self.cache);
        cache.repos.insert(
            repo.full_name.to_lowercase(),
            CachedRepo {
                repo,
                fetched_at: now_secs(),
                etag,
            },
        );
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
}
