use crate::AppState;
use crate::git_sync;
use crate::github;
use crate::models::{
    CloneProgress, CloneReport, FileContent, FileEntry, GitHubRepo, GitHubSyncIssue,
    GitHubSyncProgress, GitHubSyncReport, GitHubUser, GitSyncProgress, GitSyncReport,
    GitSyncResult, RepoDetails, RepoSummary, ScanProgress, Settings,
};
use crate::scanner;
use crate::store::Store;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, State};

fn git_operation_guard(lock: &Arc<Mutex<()>>) -> Result<MutexGuard<'_, ()>, String> {
    lock.try_lock()
        .map_err(|_| "Another Git operation is already running.".to_string())
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadmeSearchEntry {
    pub id: String,
    pub readme_path: Option<String>,
}

fn snapshots(
    store: &Store,
) -> (
    HashMap<String, Vec<String>>,
    HashSet<String>,
    HashMap<String, GitHubRepo>,
) {
    (
        store.all_tags_map(),
        store.starred_names(),
        store.cached_repo_map(),
    )
}

fn validate_directory(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if !path.is_dir() {
        return Err(format!("{} is not a directory.", path.to_string_lossy()));
    }
    Ok(path)
}

async fn scan_roots(app: &AppHandle, roots: &[String]) -> Result<Vec<RepoSummary>, String> {
    let state = app.state::<AppState>();
    let (tags, starred, github_cache) = snapshots(&state.store);
    let mut summaries = Vec::new();
    let mut seen = HashSet::new();
    for root in roots {
        let scan_root = root.clone();
        let progress_app = app.clone();
        let tags = tags.clone();
        let starred = starred.clone();
        let github_cache = github_cache.clone();
        let mut root_summaries = tauri::async_runtime::spawn_blocking(move || {
            scanner::scan_directory(
                &scan_root,
                &tags,
                &starred,
                &github_cache,
                |scanned, found, current| {
                    let _ = progress_app.emit(
                        "scan-progress",
                        ScanProgress {
                            scanned,
                            found,
                            current,
                        },
                    );
                },
            )
        })
        .await
        .map_err(|error| format!("Scan failed: {error}"))?;
        for summary in root_summaries.drain(..) {
            if seen.insert(summary.id.clone()) {
                summaries.push(summary);
            }
        }
    }
    summaries.sort_by(|left, right| {
        left.name
            .to_lowercase()
            .cmp(&right.name.to_lowercase())
            .then_with(|| left.relative_path.cmp(&right.relative_path))
    });
    Ok(summaries)
}

fn remember_roots(settings: &mut Settings, roots: &[String]) {
    settings.active_roots = roots.to_vec();
    settings.last_root = roots.first().cloned();
    for root in roots.iter().rev() {
        settings.recent_roots.retain(|recent| recent != root);
        settings.recent_roots.insert(0, root.clone());
    }
}

#[tauri::command]
pub async fn scan_directory(app: AppHandle, root: String) -> Result<Vec<RepoSummary>, String> {
    validate_directory(&root)?;
    let summaries = scan_roots(&app, std::slice::from_ref(&root)).await?;
    let state = app.state::<AppState>();
    state
        .store
        .update_settings(|settings| remember_roots(settings, std::slice::from_ref(&root)))?;
    Ok(summaries)
}

#[tauri::command]
pub async fn scan_directories(
    app: AppHandle,
    roots: Vec<String>,
) -> Result<Vec<RepoSummary>, String> {
    let mut valid_roots: Vec<String> = Vec::new();
    for root in &roots {
        if Path::new(root).is_dir() && !valid_roots.contains(root) {
            valid_roots.push(root.clone());
        }
    }
    if valid_roots.is_empty() && !roots.is_empty() {
        return Err("None of the selected folders exist.".to_string());
    }
    let summaries = scan_roots(&app, &valid_roots).await?;
    let state = app.state::<AppState>();
    state
        .store
        .update_settings(|settings| remember_roots(settings, &valid_roots))?;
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
    let state = app.state::<AppState>();
    let (tags, starred, github_cache) = snapshots(&state.store);
    let details = tauri::async_runtime::spawn_blocking(move || {
        let summary = scanner::analyze_repo(
            &repo_path,
            &PathBuf::from(&root),
            &tags,
            &starred,
            &github_cache,
        );
        let readme_markdown = summary
            .readme_path
            .as_ref()
            .and_then(|readme| scanner::read_text_lossy(Path::new(readme), 1_000_000));
        let manifest_info = scanner::analyze_manifests(&repo_path).info;
        let (_, file_count) = scanner::language_stats(&repo_path);
        RepoDetails {
            summary,
            readme_markdown,
            manifest_info,
            file_count,
        }
    })
    .await
    .map_err(|error| format!("Could not read repository: {error}"))?;
    Ok(details)
}

#[tauri::command]
pub async fn search_readmes(
    entries: Vec<ReadmeSearchEntry>,
    query: String,
) -> Result<Vec<String>, String> {
    let query = query.trim().to_lowercase();
    if query.chars().count() < 3 {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || {
        entries
            .into_iter()
            .filter_map(|entry| {
                let path = entry.readme_path?;
                let contents = scanner::read_text_lossy(Path::new(&path), 1_000_000)?;
                if contents.to_lowercase().contains(&query) {
                    Some(entry.id)
                } else {
                    None
                }
            })
            .collect()
    })
    .await
    .map_err(|error| format!("README search failed: {error}"))
}

#[tauri::command]
pub fn list_directory(path: String) -> Result<Vec<FileEntry>, String> {
    let directory = validate_directory(&path)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&directory)
        .map_err(|error| error.to_string())?
        .flatten()
    {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".git" {
            continue;
        }
        let path = entry.path();
        let metadata = entry.metadata().ok();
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
pub fn read_text_file(path: String, max_bytes: Option<usize>) -> Result<FileContent, String> {
    let limit = max_bytes.unwrap_or(512 * 1024);
    let bytes = fs::read(&path).map_err(|error| format!("Could not read file: {error}"))?;
    let truncated = bytes.len() > limit;
    let slice = if truncated {
        &bytes[..limit]
    } else {
        &bytes[..]
    };
    let is_binary = slice.iter().take(8192).any(|byte| *byte == 0);
    Ok(FileContent {
        path,
        content: if is_binary {
            String::new()
        } else {
            String::from_utf8_lossy(slice).to_string()
        },
        truncated,
        is_binary,
    })
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.store.settings()
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<Settings, String> {
    state.store.update_settings(|current| {
        let mut incoming = settings;
        incoming.last_auto_sync_at = current.last_auto_sync_at;
        incoming.last_git_sync_at = current.last_git_sync_at;
        *current = incoming;
    })
}

#[tauri::command]
pub fn set_repo_tags(
    state: State<'_, AppState>,
    path: String,
    tags: Vec<String>,
) -> Result<(), String> {
    let mut cleaned: Vec<String> = tags
        .into_iter()
        .map(|tag| tag.trim().to_lowercase())
        .filter(|tag| !tag.is_empty())
        .collect();
    cleaned.sort();
    cleaned.dedup();
    cleaned.truncate(20);
    state.store.set_tags(path, cleaned)
}

#[tauri::command]
pub fn get_all_tags(state: State<'_, AppState>) -> Vec<String> {
    state.store.all_tags()
}

#[tauri::command]
pub fn clear_github_cache(state: State<'_, AppState>) -> Result<(), String> {
    state.store.clear_github_cache()
}

#[tauri::command]
pub fn detect_github_token() -> Result<Option<String>, String> {
    if let Ok(token) = std::env::var("GITHUB_TOKEN") {
        if !token.trim().is_empty() {
            return Ok(Some(token.trim().to_string()));
        }
    }
    let candidates = [
        "gh",
        "/opt/homebrew/bin/gh",
        "/usr/local/bin/gh",
        "/usr/bin/gh",
    ];
    for candidate in candidates {
        if let Ok(output) = Command::new(candidate).args(["auth", "token"]).output() {
            if output.status.success() {
                let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if !token.is_empty() {
                    return Ok(Some(token));
                }
            }
        }
    }
    Ok(None)
}

fn run_command(mut command: Command) -> Result<(), String> {
    let status = command
        .status()
        .map_err(|error| format!("Could not launch application: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("The application could not open this path.".to_string())
    }
}

#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let mut command = Command::new("open");
        command.arg(&path);
        run_command(command)
    }
    #[cfg(target_os = "linux")]
    {
        let mut command = Command::new("xdg-open");
        command.arg(&path);
        run_command(command)
    }
    #[cfg(target_os = "windows")]
    {
        let mut command = Command::new("cmd");
        command.args(["/C", "start", "", &path]);
        run_command(command)
    }
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let mut command = Command::new("open");
        command.args(["-R", &path]);
        run_command(command)
    }
    #[cfg(target_os = "linux")]
    {
        let parent = Path::new(&path)
            .parent()
            .map(|parent| parent.to_string_lossy().to_string())
            .unwrap_or(path);
        let mut command = Command::new("xdg-open");
        command.arg(parent);
        run_command(command)
    }
    #[cfg(target_os = "windows")]
    {
        let mut command = Command::new("explorer");
        command.args(["/select,", &path]);
        run_command(command)
    }
}

#[tauri::command]
pub fn open_in_editor(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let mut command = Command::new("open");
        command.args(["-a", "Visual Studio Code", &path]);
        if run_command(command).is_ok() {
            return Ok(());
        }
    }
    let mut command = Command::new("code");
    command.arg(&path);
    run_command(command)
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

#[tauri::command]
pub async fn github_sync_local(app: AppHandle, root: String) -> Result<GitHubSyncReport, String> {
    validate_directory(&root)?;
    let state = app.state::<AppState>();
    let (tags, starred, github_cache) = snapshots(&state.store);
    let scan_root = root.clone();
    let mut summaries = tauri::async_runtime::spawn_blocking(move || {
        scanner::scan_directory(&scan_root, &tags, &starred, &github_cache, |_, _, _| {})
    })
    .await
    .map_err(|error| format!("Scan failed: {error}"))?;
    let total = summaries
        .iter()
        .filter(|summary| {
            summary
                .remote
                .as_ref()
                .and_then(|remote| remote.full_name())
                .is_some()
        })
        .count();
    let mut done = 0usize;
    let mut issues = Vec::new();
    for summary in summaries.iter_mut() {
        let Some((owner, repo_name)) = summary
            .remote
            .as_ref()
            .and_then(|remote| remote.full_name())
            .and_then(|full_name| {
                let (owner, repo) = full_name.split_once('/')?;
                Some((owner.to_string(), repo.to_string()))
            })
        else {
            continue;
        };
        done += 1;
        let _ = app.emit(
            "github-sync-progress",
            GitHubSyncProgress {
                done,
                total,
                current: summary.name.clone(),
            },
        );
        match github::repo_for_sync(&state.store, &state.http, &owner, &repo_name).await {
            Ok(repo) => {
                summary.stars = Some(repo.stargazers_count);
                summary.is_starred = state
                    .store
                    .starred_names()
                    .contains(&repo.full_name.to_lowercase());
                if summary.description.is_none() {
                    summary.description = repo.description.clone();
                }
                if summary.summary.is_none() {
                    summary.summary = repo.description.clone();
                }
                summary.github = Some(repo);
            }
            Err(error) => {
                if error.is_sync_fatal() {
                    return Err(error.message);
                }
                issues.push(GitHubSyncIssue {
                    repo: summary.name.clone(),
                    message: error.message,
                });
            }
        }
    }
    Ok(GitHubSyncReport {
        repos: summaries,
        issues,
    })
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
    let state = app.state::<AppState>();
    let _ = state.store.update_settings(|settings| {
        settings.last_git_sync_at = Some(crate::store::now_secs());
    });
    Ok(result)
}

#[tauri::command]
pub async fn pull_repositories(
    app: AppHandle,
    roots: Vec<String>,
    automatic: bool,
) -> Result<GitSyncReport, String> {
    if roots.is_empty() {
        return Ok(GitSyncReport::default());
    }
    let operation = app.state::<AppState>().git_operation.clone();
    let progress_app = app.clone();
    let report = tauri::async_runtime::spawn_blocking(move || {
        let _guard = git_operation_guard(&operation)?;
        git_sync::pull_repositories(&roots, |done, total, current| {
            let _ = progress_app.emit(
                "git-sync-progress",
                GitSyncProgress {
                    done,
                    total,
                    current,
                },
            );
        })
    })
    .await
    .map_err(|error| format!("Git sync failed: {error}"))??;
    let state = app.state::<AppState>();
    let now = crate::store::now_secs();
    let _ = state.store.update_settings(|settings| {
        settings.last_git_sync_at = Some(now);
        if automatic {
            settings.last_auto_sync_at = Some(now);
        }
    });
    Ok(report)
}

#[tauri::command]
pub async fn clone_repositories(
    app: AppHandle,
    root: String,
    sources: Vec<String>,
) -> Result<CloneReport, String> {
    let operation = app.state::<AppState>().git_operation.clone();
    let progress_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = git_operation_guard(&operation)?;
        git_sync::clone_repositories(&root, &sources, |done, total, current| {
            let _ = progress_app.emit(
                "clone-progress",
                CloneProgress {
                    done,
                    total,
                    current,
                },
            );
        })
    })
    .await
    .map_err(|error| format!("Clone failed: {error}"))?
}
