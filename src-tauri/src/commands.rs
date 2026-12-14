use crate::AppState;
use crate::git_sync;
use crate::github;
use crate::launch;
use crate::models::{
    CloneProgress, CloneRepoResult, FileContent, FileEntry, GitHubRepo, GitHubSyncProgress,
    GitHubSyncReport, GitHubUser, GitSyncProgress, GitSyncReport, GitSyncResult, InstalledApps,
    ReadmeMatch, RepoDetails, RepoLocation, RepoSummary, ScanProgress, Settings, SettingsPatch,
};
use crate::process::background_command;
use crate::scanner::{self, ScanContext};
use crate::store::{Store, now_secs};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, State};

fn git_operation_guard(lock: &Arc<Mutex<()>>) -> Result<MutexGuard<'_, ()>, String> {
    lock.try_lock()
        .map_err(|_| "Another Git operation is already running.".to_string())
}

fn scan_context(store: &Store) -> ScanContext {
    ScanContext {
        tags: store.all_tags_map(),
        starred: store.starred_names(),
        github: store.cached_repo_map(),
        now: now_secs(),
    }
}

fn validate_directory(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if !path.is_dir() {
        return Err(format!("{} is not a directory.", path.to_string_lossy()));
    }
    Ok(path)
}

/// Lets README images under scanned folders load through the asset protocol.
fn allow_assets(app: &AppHandle, roots: &[String]) {
    let scope = app.asset_protocol_scope();
    for root in roots {
        if Path::new(root).is_dir() {
            let _ = scope.allow_directory(root, true);
        }
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.store.settings()
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    patch: SettingsPatch,
) -> Result<Settings, String> {
    state.store.patch_settings(patch)
}

/// Records which remembered folders are active. Every active folder is also
/// remembered, most recently activated first.
#[tauri::command]
pub fn set_active_roots(
    state: State<'_, AppState>,
    roots: Vec<String>,
) -> Result<Settings, String> {
    let mut unique: Vec<String> = Vec::new();
    for root in roots {
        if !unique.contains(&root) {
            unique.push(root);
        }
    }
    state.store.update_settings(|settings| {
        for root in unique.iter().rev() {
            if !settings.recent_roots.contains(root) {
                settings.recent_roots.insert(0, root.clone());
            }
        }
        settings.active_roots = unique.clone();
        settings.last_root = unique.first().cloned();
    })
}

/// Forgets remembered folders and drops their cached summaries.
#[tauri::command]
pub fn forget_roots(state: State<'_, AppState>, roots: Vec<String>) -> Result<Settings, String> {
    let settings = state.store.update_settings(|settings| {
        settings.recent_roots.retain(|root| !roots.contains(root));
        settings.active_roots.retain(|root| !roots.contains(root));
        if settings
            .last_root
            .as_ref()
            .is_some_and(|root| roots.contains(root))
        {
            settings.last_root = settings.active_roots.first().cloned();
        }
    })?;
    state.store.prune_library(&settings.recent_roots)?;
    Ok(settings)
}

/// The summaries from the last scan of `roots`, for an instant first paint.
#[tauri::command]
pub fn cached_library(app: AppHandle, roots: Vec<String>) -> Vec<RepoSummary> {
    allow_assets(&app, &roots);
    app.state::<AppState>().store.cached_library(&roots)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub repos: Vec<RepoSummary>,
    /// Requested folders that no longer exist.
    pub missing: Vec<String>,
}

#[tauri::command]
pub async fn scan_roots(
    app: AppHandle,
    roots: Vec<String>,
    scan_id: u64,
) -> Result<ScanResult, String> {
    let mut existing: Vec<String> = Vec::new();
    let mut missing = Vec::new();
    for root in roots {
        if existing.contains(&root) || missing.contains(&root) {
            continue;
        }
        if Path::new(&root).is_dir() {
            existing.push(root);
        } else {
            missing.push(root);
        }
    }
    allow_assets(&app, &existing);
    let context = scan_context(&app.state::<AppState>().store);
    let progress_app = app.clone();
    let scan_paths: Vec<PathBuf> = existing.iter().map(PathBuf::from).collect();
    let analyses = tauri::async_runtime::spawn_blocking(move || {
        scanner::scan_roots(&scan_paths, &context, |scanned, found, current| {
            let _ = progress_app.emit(
                "scan-progress",
                ScanProgress {
                    scan_id,
                    scanned,
                    found,
                    current: current
                        .file_name()
                        .map(|name| name.to_string_lossy().to_string())
                        .unwrap_or_default(),
                },
            );
        })
    })
    .await
    .map_err(|error| format!("Scan failed: {error}"))?;

    let state = app.state::<AppState>();
    let mut repos = Vec::with_capacity(analyses.len());
    for analysis in analyses {
        state
            .readmes
            .insert(&analysis.summary.id, analysis.readme_markdown.as_deref());
        repos.push(analysis.summary);
    }
    state.store.replace_library(&existing, &repos)?;
    Ok(ScanResult { repos, missing })
}

/// Re-analyzes specific repositories, for example after a pull.
#[tauri::command]
pub async fn refresh_repos(
    app: AppHandle,
    repos: Vec<RepoLocation>,
) -> Result<Vec<RepoSummary>, String> {
    let context = scan_context(&app.state::<AppState>().store);
    let analyses = tauri::async_runtime::spawn_blocking(move || {
        repos
            .par_iter()
            .filter(|location| Path::new(&location.path).is_dir())
            .map(|location| {
                scanner::analyze(
                    Path::new(&location.path),
                    Path::new(&location.root),
                    &context,
                )
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|error| format!("Could not refresh repositories: {error}"))?;
    let state = app.state::<AppState>();
    let summaries: Vec<RepoSummary> = analyses
        .into_iter()
        .map(|analysis| {
            state
                .readmes
                .insert(&analysis.summary.id, analysis.readme_markdown.as_deref());
            analysis.summary
        })
        .collect();
    state.store.update_library(&summaries)?;
    Ok(summaries)
}

#[tauri::command]
pub async fn get_repo_details(
    app: AppHandle,
    path: String,
    root: String,
) -> Result<RepoDetails, String> {
    let repo_path = PathBuf::from(&path);
    if !repo_path.is_dir() {
        return Err("Repository folder no longer exists.".to_string());
    }
    let context = scan_context(&app.state::<AppState>().store);
    let details = tauri::async_runtime::spawn_blocking(move || {
        scanner::repo_details(&repo_path, Path::new(&root), &context)
    })
    .await
    .map_err(|error| format!("Could not read repository: {error}"))?;
    app.state::<AppState>()
        .readmes
        .insert(&details.summary.id, details.readme_markdown.as_deref());
    Ok(details)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadmeSearchEntry {
    pub id: String,
    pub readme_path: Option<String>,
}

#[tauri::command]
pub async fn search_readmes(
    app: AppHandle,
    entries: Vec<ReadmeSearchEntry>,
    query: String,
) -> Result<Vec<ReadmeMatch>, String> {
    if query.trim().chars().count() < 2 {
        return Ok(Vec::new());
    }
    let candidates: Vec<(String, Option<String>)> = entries
        .into_iter()
        .map(|entry| (entry.id, entry.readme_path))
        .collect();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<AppState>().readmes.search(&candidates, &query)
    })
    .await
    .map_err(|error| format!("README search failed: {error}"))
}

#[tauri::command]
pub async fn list_directory(path: String) -> Result<Vec<FileEntry>, String> {
    let directory = validate_directory(&path)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&directory)
        .map_err(|error| error.to_string())?
        .flatten()
    {
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(
            name.as_str(),
            ".git" | ".DS_Store" | "Thumbs.db" | "desktop.ini"
        ) {
            continue;
        }
        let path = entry.path();
        let metadata = fs::metadata(&path).ok();
        let is_dir = metadata
            .as_ref()
            .map(|metadata| metadata.is_dir())
            .unwrap_or(false);
        entries.push(FileEntry {
            name: name.clone(),
            path: path.to_string_lossy().to_string(),
            is_dir,
            size: metadata.map(|metadata| metadata.len()).unwrap_or(0),
            extension: path
                .extension()
                .map(|extension| extension.to_string_lossy().to_lowercase()),
        });
        if entries.len() >= 3000 {
            break;
        }
    }
    entries.sort_by(|left, right| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
pub async fn read_text_file(path: String, max_bytes: Option<usize>) -> Result<FileContent, String> {
    use std::io::Read;
    let limit = max_bytes.unwrap_or(512 * 1024);
    let file = fs::File::open(&path).map_err(|error| format!("Could not read file: {error}"))?;
    let length = file.metadata().map(|metadata| metadata.len()).unwrap_or(0);
    let mut bytes = Vec::with_capacity(limit.min(length as usize));
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Could not read file: {error}"))?;
    let truncated = bytes.len() > limit;
    bytes.truncate(limit);
    let is_binary = bytes.iter().take(8192).any(|byte| *byte == 0);
    Ok(FileContent {
        path,
        content: if is_binary {
            String::new()
        } else {
            String::from_utf8_lossy(&bytes).to_string()
        },
        truncated,
        is_binary,
    })
}

#[tauri::command]
pub fn set_repo_tags(
    state: State<'_, AppState>,
    path: String,
    tags: Vec<String>,
) -> Result<Vec<String>, String> {
    let mut cleaned: Vec<String> = tags
        .into_iter()
        .map(|tag| tag.trim().to_lowercase())
        .filter(|tag| !tag.is_empty())
        .collect();
    cleaned.sort();
    cleaned.dedup();
    cleaned.truncate(20);
    state.store.set_tags(path, cleaned.clone())?;
    Ok(cleaned)
}

#[tauri::command]
pub fn clear_github_cache(state: State<'_, AppState>) -> Result<(), String> {
    state.store.clear_github_cache()
}

#[tauri::command]
pub async fn detect_github_token() -> Result<Option<String>, String> {
    if let Ok(token) = std::env::var("GITHUB_TOKEN")
        && !token.trim().is_empty()
    {
        return Ok(Some(token.trim().to_string()));
    }
    let candidates: &[&str] = if cfg!(unix) {
        &[
            "gh",
            "/opt/homebrew/bin/gh",
            "/usr/local/bin/gh",
            "/usr/bin/gh",
        ]
    } else {
        &["gh"]
    };
    for candidate in candidates {
        if let Ok(output) = background_command(candidate)
            .args(["auth", "token"])
            .output()
            && output.status.success()
        {
            let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !token.is_empty() {
                return Ok(Some(token));
            }
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn detect_apps() -> InstalledApps {
    launch::installed_apps()
}

#[tauri::command]
pub async fn open_path(path: String) -> Result<(), String> {
    launch::open_path(&path)
}

#[tauri::command]
pub async fn reveal_path(path: String) -> Result<(), String> {
    launch::reveal_path(&path)
}

#[tauri::command]
pub async fn open_in_editor(app: AppHandle, path: String) -> Result<(), String> {
    let editor = app.state::<AppState>().store.settings().editor;
    launch::open_in_editor(&path, editor.as_deref())
}

#[tauri::command]
pub async fn open_in_terminal(app: AppHandle, path: String) -> Result<(), String> {
    let terminal = app.state::<AppState>().store.settings().terminal;
    launch::open_in_terminal(&path, terminal.as_deref())
}

#[tauri::command]
pub async fn github_validate_token(
    state: State<'_, AppState>,
    token: String,
) -> Result<GitHubUser, String> {
    github::validate_token(&state.http, &token).await
}

#[tauri::command]
pub async fn github_starred(
    state: State<'_, AppState>,
    refresh: bool,
) -> Result<Vec<GitHubRepo>, String> {
    github::starred(&state.store, &state.http, refresh).await
}

#[tauri::command]
pub async fn github_repo(
    state: State<'_, AppState>,
    owner: String,
    repo: String,
    refresh: bool,
) -> Result<GitHubRepo, String> {
    github::repo(&state.store, &state.http, &owner, &repo, refresh).await
}

#[tauri::command]
pub async fn github_readme(
    state: State<'_, AppState>,
    owner: String,
    repo: String,
    refresh: bool,
) -> Result<String, String> {
    github::readme(&state.store, &state.http, &owner, &repo, refresh).await
}

/// Refreshes GitHub metadata (description, topics, stars, license) for the
/// given `owner/repo` names.
#[tauri::command]
pub async fn github_sync(
    app: AppHandle,
    full_names: Vec<String>,
) -> Result<GitHubSyncReport, String> {
    let state = app.state::<AppState>();
    let progress_app = app.clone();
    Ok(github::sync_repos(
        &state.store,
        &state.http,
        &full_names,
        |done, total, current| {
            let _ = progress_app.emit(
                "github-sync-progress",
                GitHubSyncProgress {
                    done,
                    total,
                    current: current.to_string(),
                },
            );
        },
    )
    .await)
}

#[tauri::command]
pub async fn pull_repository(app: AppHandle, path: String) -> Result<GitSyncResult, String> {
    let repository = PathBuf::from(&path);
    if !repository.is_dir() {
        return Err("Repository folder no longer exists.".to_string());
    }
    let operation = app.state::<AppState>().git_operation.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _guard = git_operation_guard(&operation)?;
        Ok::<GitSyncResult, String>(git_sync::pull_repository(&repository))
    })
    .await
    .map_err(|error| format!("Git sync failed: {error}"))??;
    let _ = app.state::<AppState>().store.update_settings(|settings| {
        settings.last_git_sync_at = Some(now_secs());
    });
    Ok(result)
}

fn emit_git_progress(app: &AppHandle) -> impl Fn(usize, usize, String) + Sync + use<> {
    let app = app.clone();
    move |done, total, current| {
        let _ = app.emit(
            "git-sync-progress",
            GitSyncProgress {
                done,
                total,
                current,
            },
        );
    }
}

#[tauri::command]
pub async fn pull_repositories(
    app: AppHandle,
    paths: Vec<String>,
    automatic: bool,
) -> Result<GitSyncReport, String> {
    if paths.is_empty() {
        return Ok(GitSyncReport::from_results("pull", Vec::new()));
    }
    let operation = app.state::<AppState>().git_operation.clone();
    let progress = emit_git_progress(&app);
    let report = tauri::async_runtime::spawn_blocking(move || {
        let _guard = git_operation_guard(&operation)?;
        git_sync::pull_repositories(&paths, progress)
    })
    .await
    .map_err(|error| format!("Git sync failed: {error}"))??;
    let now = now_secs();
    let _ = app.state::<AppState>().store.update_settings(|settings| {
        settings.last_git_sync_at = Some(now);
        if automatic {
            settings.last_auto_sync_at = Some(now);
        }
    });
    Ok(report)
}

#[tauri::command]
pub async fn fetch_repositories(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<GitSyncReport, String> {
    if paths.is_empty() {
        return Ok(GitSyncReport::from_results("fetch", Vec::new()));
    }
    let operation = app.state::<AppState>().git_operation.clone();
    let progress = emit_git_progress(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = git_operation_guard(&operation)?;
        git_sync::fetch_repositories(&paths, progress)
    })
    .await
    .map_err(|error| format!("Git fetch failed: {error}"))?
}

/// Clones one repository into `root`. Clones queue behind any running Git
/// operation instead of failing, so several can be requested back to back.
/// Progress arrives as `clone-progress` events tagged with `id`.
#[tauri::command]
pub async fn clone_repository(
    app: AppHandle,
    id: String,
    root: String,
    source: String,
) -> Result<CloneRepoResult, String> {
    let operation = app.state::<AppState>().git_operation.clone();
    let progress_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = operation
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        git_sync::clone_repository(&root, &source, |stage| {
            let _ = progress_app.emit(
                "clone-progress",
                CloneProgress {
                    id: id.clone(),
                    phase: stage.phase,
                    fraction: stage.fraction,
                },
            );
        })
    })
    .await
    .map_err(|error| format!("Clone failed: {error}"))
}
