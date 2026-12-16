use crate::git_info::GitInspection;
use crate::models::{CloneRepoResult, GitSyncReport, GitSyncResult};
use crate::process::background_command;
use git2::Repository;
use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const PULL_TIMEOUT: Duration = Duration::from_secs(300);
const FETCH_TIMEOUT: Duration = Duration::from_secs(180);
const CLONE_TIMEOUT: Duration = Duration::from_secs(900);
const BETWEEN_OPERATIONS: Duration = Duration::from_millis(200);
/// Repositories fetched or pulled at once. Network-bound work overlaps well,
/// and a small number keeps SSH agents and Git hosts comfortable.
const BATCH_WORKERS: usize = 4;

/// The `git` to run. Apps started from the macOS Dock or Finder get a minimal
/// `PATH`, so common install locations are checked before falling back to a
/// `PATH` lookup, which is how Git for Windows and Linux packages are found.
fn git_binary() -> &'static str {
    static GIT: OnceLock<String> = OnceLock::new();
    GIT.get_or_init(|| {
        let candidates: &[&str] = if cfg!(unix) {
            &[
                "/opt/homebrew/bin/git",
                "/usr/local/bin/git",
                "/usr/bin/git",
                "/bin/git",
            ]
        } else {
            &[]
        };
        for candidate in candidates {
            if Path::new(candidate).is_file() {
                return candidate.to_string();
            }
        }
        "git".to_string()
    })
}

/// A `git` command with a `PATH` that also finds what Git itself runs:
/// `git-lfs` filters, credential helpers such as `gh`, and SSH wrappers. An
/// app opened from the Dock inherits only the system folders, so Git found
/// in Homebrew would otherwise fail on any repository that uses LFS.
fn git_command() -> std::process::Command {
    let mut command = background_command(git_binary());
    if let Some(path) = git_path() {
        command.env("PATH", path);
    }
    command
}

fn git_path() -> Option<&'static OsString> {
    static PATH: OnceLock<Option<OsString>> = OnceLock::new();
    PATH.get_or_init(|| {
        let mut folders: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|path| std::env::split_paths(&path).collect())
            .unwrap_or_default();
        let mut extra: Vec<PathBuf> = Path::new(git_binary())
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .map(Path::to_path_buf)
            .into_iter()
            .collect();
        if cfg!(unix) {
            extra.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
        }
        for folder in extra {
            if folder.is_dir() && !folders.contains(&folder) {
                folders.push(folder);
            }
        }
        std::env::join_paths(folders).ok()
    })
    .as_ref()
}

struct GitOutput {
    success: bool,
    stdout: String,
    stderr: String,
}

fn temporary_output(label: &str) -> PathBuf {
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "staring-git-{}-{nonce}-{sequence}-{label}.log",
        std::process::id()
    ))
}

fn run_git(args: &[OsString], timeout: Duration) -> Result<GitOutput, String> {
    let stdout_path = temporary_output("stdout");
    let stderr_path = temporary_output("stderr");
    let stdout_file = fs::File::create(&stdout_path)
        .map_err(|error| format!("Could not prepare Git output: {error}"))?;
    let stderr_file = fs::File::create(&stderr_path)
        .map_err(|error| format!("Could not prepare Git output: {error}"))?;
    let child = git_command()
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "Never")
        .env("GIT_PAGER", "cat")
        .env("PAGER", "cat")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout_file))
        .stderr(Stdio::from(stderr_file))
        .spawn();
    let mut child = match child {
        Ok(child) => child,
        Err(error) => {
            let _ = fs::remove_file(&stdout_path);
            let _ = fs::remove_file(&stderr_path);
            return Err(format!("Could not launch Git: {error}"));
        }
    };

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = fs::remove_file(&stdout_path);
                let _ = fs::remove_file(&stderr_path);
                return Err(format!(
                    "Git timed out after {} seconds.",
                    timeout.as_secs()
                ));
            }
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = fs::remove_file(&stdout_path);
                let _ = fs::remove_file(&stderr_path);
                return Err(format!("Could not wait for Git: {error}"));
            }
        }
    };

    let stdout = fs::read_to_string(&stdout_path).unwrap_or_default();
    let stderr = fs::read_to_string(&stderr_path).unwrap_or_default();
    let _ = fs::remove_file(&stdout_path);
    let _ = fs::remove_file(&stderr_path);
    Ok(GitOutput {
        success: status.success(),
        stdout,
        stderr,
    })
}

/// Runs Git like [`run_git`], but hands each line of standard error to
/// `on_line` as it arrives. Git ends progress updates with a carriage return,
/// so both `\r` and `\n` end a line. Progress lines are left out of the
/// returned output so that failures read cleanly.
fn run_git_streaming<F>(
    args: &[OsString],
    timeout: Duration,
    mut on_line: F,
) -> Result<GitOutput, String>
where
    F: FnMut(&str),
{
    use std::io::Read;
    use std::sync::mpsc;

    let mut child = git_command()
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "Never")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not launch Git: {error}"))?;
    let mut stderr = child.stderr.take().ok_or("Could not read Git output.")?;
    let (sender, receiver) = mpsc::channel::<String>();
    let reader = thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        let mut pending = Vec::new();
        loop {
            match stderr.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(read) => {
                    for &byte in &buffer[..read] {
                        if byte == b'\r' || byte == b'\n' {
                            if !pending.is_empty() {
                                let _ = sender.send(String::from_utf8_lossy(&pending).into_owned());
                                pending.clear();
                            }
                        } else {
                            pending.push(byte);
                        }
                    }
                }
            }
        }
        if !pending.is_empty() {
            let _ = sender.send(String::from_utf8_lossy(&pending).into_owned());
        }
    });

    let mut kept = Vec::new();
    let mut take = |line: String, kept: &mut Vec<String>| {
        on_line(&line);
        if parse_clone_stage(&line).is_none() {
            kept.push(line);
        }
    };
    let started = Instant::now();
    let status = loop {
        while let Ok(line) = receiver.try_recv() {
            take(line, &mut kept);
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "Git timed out after {} seconds.",
                    timeout.as_secs()
                ));
            }
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Could not wait for Git: {error}"));
            }
        }
    };
    let _ = reader.join();
    for line in receiver.try_iter() {
        take(line, &mut kept);
    }
    Ok(GitOutput {
        success: status.success(),
        stdout: String::new(),
        stderr: kept.join("\n"),
    })
}

fn output_detail(output: &GitOutput) -> String {
    let combined = if output.stderr.trim().is_empty() {
        output.stdout.trim()
    } else {
        output.stderr.trim()
    };
    let lines: Vec<&str> = combined
        .lines()
        .filter(|line| !line.trim().is_empty())
        .collect();
    lines
        .iter()
        .skip(lines.len().saturating_sub(4))
        .copied()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(500)
        .collect()
}

fn head_oid(path: &Path) -> Option<String> {
    let repository = Repository::open(path).ok()?;
    let oid = repository.head().ok()?.target()?;
    Some(oid.to_string())
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn result(
    path: &Path,
    state: &str,
    message: impl Into<String>,
    from: Option<String>,
    to: Option<String>,
) -> GitSyncResult {
    GitSyncResult {
        path: path.to_string_lossy().to_string(),
        name: display_name(path),
        state: state.to_string(),
        message: message.into(),
        from,
        to,
        status: GitInspection::from_path(path)
            .ok()
            .map(|inspection| inspection.status()),
    }
}

/// Why a pull would be unsafe for this checkout, if it would be.
fn pull_blocker(inspection: &GitInspection) -> Option<&'static str> {
    if !inspection.status_readable {
        Some("could not inspect the working tree.")
    } else if !inspection.has_commits {
        Some("repository has no commits.")
    } else if inspection.conflicted {
        Some("unresolved merge conflicts.")
    } else if inspection.changes > 0 {
        // Untracked files don't block a fast-forward; if an incoming file
        // would overwrite one, Git refuses and leaves everything in place.
        Some("uncommitted local changes.")
    } else if inspection.detached {
        Some("detached HEAD.")
    } else if !inspection.has_upstream {
        Some("no upstream branch configured.")
    } else {
        None
    }
}

fn failure_message(name: &str, operation: &str, output: &GitOutput) -> String {
    let detail = output_detail(output);
    let lower = detail.to_lowercase();
    if lower.contains("not possible to fast-forward")
        || lower.contains("diverging")
        || lower.contains("non-fast-forward")
    {
        format!(
            "{name}: remote history was rewritten or branches diverged. Fast-forward-only sync left it unchanged."
        )
    } else if lower.contains("authentication")
        || lower.contains("could not read username")
        || lower.contains("permission denied")
    {
        format!("{name}: Git authentication failed. {detail}")
    } else if detail.is_empty() {
        format!("{name}: Git {operation} failed.")
    } else {
        format!("{name}: {detail}")
    }
}

pub fn pull_repository(path: &Path) -> GitSyncResult {
    let before = head_oid(path);
    let inspection = match GitInspection::from_path(path) {
        Ok(inspection) => inspection,
        Err(error) => return result(path, "failed", error, before, None),
    };
    let name = display_name(path);
    if let Some(reason) = pull_blocker(&inspection) {
        return result(path, "skipped", format!("{name}: {reason}"), before, None);
    }
    let args: Vec<OsString> = vec![
        OsString::from("-C"),
        path.as_os_str().to_os_string(),
        OsString::from("pull"),
        OsString::from("--ff-only"),
        OsString::from("--no-rebase"),
        OsString::from("--no-edit"),
        OsString::from("--no-autostash"),
        OsString::from("--quiet"),
    ];
    match run_git(&args, PULL_TIMEOUT) {
        Ok(output) if output.success => {
            let after = head_oid(path);
            if before == after {
                result(
                    path,
                    "upToDate",
                    format!("{name}: already up to date."),
                    before.clone(),
                    after,
                )
            } else {
                result(
                    path,
                    "updated",
                    format!("{name}: fast-forwarded successfully."),
                    before,
                    after,
                )
            }
        }
        Ok(output) => result(
            path,
            "failed",
            failure_message(&name, "pull", &output),
            before,
            None,
        ),
        Err(error) => result(path, "failed", format!("{name}: {error}"), before, None),
    }
}

/// Updates remote-tracking branches without touching the working tree or any
/// local branch, so ahead/behind counts reflect the remote.
pub fn fetch_repository(path: &Path) -> GitSyncResult {
    let name = display_name(path);
    let has_remote = Repository::open(path)
        .ok()
        .and_then(|repository| repository.remotes().ok().map(|names| !names.is_empty()))
        .unwrap_or(false);
    if !has_remote {
        return result(
            path,
            "skipped",
            format!("{name}: no remote configured."),
            None,
            None,
        );
    }
    let args: Vec<OsString> = vec![
        OsString::from("-C"),
        path.as_os_str().to_os_string(),
        OsString::from("fetch"),
        OsString::from("--quiet"),
    ];
    match run_git(&args, FETCH_TIMEOUT) {
        Ok(output) if output.success => {
            let mut fetched = result(path, "upToDate", String::new(), None, None);
            let status = fetched.status.clone().unwrap_or_default();
            if status.behind > 0 {
                fetched.state = "incoming".to_string();
                fetched.message = format!(
                    "{name}: {} new {} on {}.",
                    status.behind,
                    if status.behind == 1 {
                        "commit"
                    } else {
                        "commits"
                    },
                    status.upstream.as_deref().unwrap_or("the upstream branch")
                );
            } else if !status.has_upstream {
                fetched.message = format!("{name}: fetched; the current branch has no upstream.");
            } else {
                fetched.message = format!(
                    "{name}: up to date with {}.",
                    status.upstream.as_deref().unwrap_or("upstream")
                );
            }
            fetched
        }
        Ok(output) => result(
            path,
            "failed",
            failure_message(&name, "fetch", &output),
            None,
            None,
        ),
        Err(error) => result(path, "failed", format!("{name}: {error}"), None, None),
    }
}

fn unique_repositories(paths: &[String]) -> Result<Vec<PathBuf>, String> {
    let mut repositories = Vec::new();
    let mut seen = HashSet::new();
    for path in paths {
        let repository = PathBuf::from(path);
        if !repository.is_dir() {
            continue;
        }
        if seen.insert(repository.clone()) {
            repositories.push(repository);
        }
    }
    if repositories.is_empty() && !paths.is_empty() {
        return Err("None of the selected repositories exist.".to_string());
    }
    repositories.sort_by_key(|path| path.to_string_lossy().to_lowercase());
    Ok(repositories)
}

/// Runs `operation` over `paths` with a few workers. Results keep the
/// sorted path order; `progress` receives (finished, total, name).
fn run_batch<F>(
    paths: &[String],
    operation: fn(&Path) -> GitSyncResult,
    progress: F,
) -> Result<Vec<GitSyncResult>, String>
where
    F: Fn(usize, usize, String) + Sync,
{
    let repositories = unique_repositories(paths)?;
    let total = repositories.len();
    let next = AtomicUsize::new(0);
    let finished = AtomicUsize::new(0);
    let slots: Mutex<Vec<Option<GitSyncResult>>> = Mutex::new(vec![None; total]);
    progress(0, total, String::new());
    thread::scope(|scope| {
        for _ in 0..BATCH_WORKERS.min(total.max(1)) {
            scope.spawn(|| {
                loop {
                    let index = next.fetch_add(1, Ordering::SeqCst);
                    let Some(repository) = repositories.get(index) else {
                        break;
                    };
                    let outcome = operation(repository);
                    slots
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())[index] = Some(outcome);
                    let done = finished.fetch_add(1, Ordering::SeqCst) + 1;
                    progress(done, total, display_name(repository));
                    if done < total {
                        thread::sleep(BETWEEN_OPERATIONS);
                    }
                }
            });
        }
    });
    Ok(slots
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .into_iter()
        .flatten()
        .collect())
}

pub fn pull_repositories<F>(paths: &[String], progress: F) -> Result<GitSyncReport, String>
where
    F: Fn(usize, usize, String) + Sync,
{
    let results = run_batch(paths, pull_repository, progress)?;
    Ok(GitSyncReport::from_results("pull", results))
}

pub fn fetch_repositories<F>(paths: &[String], progress: F) -> Result<GitSyncReport, String>
where
    F: Fn(usize, usize, String) + Sync,
{
    let results = run_batch(paths, fetch_repository, progress)?;
    Ok(GitSyncReport::from_results("fetch", results))
}

#[derive(Debug)]
struct CloneSource {
    url: String,
    name: String,
}

fn repo_name_from_path(path: &str) -> Option<String> {
    let segment = path.trim().trim_end_matches('/').rsplit('/').next()?;
    let name = segment.strip_suffix(".git").unwrap_or(segment);
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains(['/', '\\', '\0'])
        || name.chars().any(char::is_whitespace)
    {
        None
    } else {
        Some(name.to_string())
    }
}

fn valid_shorthand_part(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "-_.".contains(character))
}

fn parse_clone_source(source: &str) -> Result<CloneSource, String> {
    let source = source.trim();
    if source.is_empty() {
        return Err("Empty repository URL.".to_string());
    }
    if source.chars().any(char::is_whitespace) {
        return Err("Repository URLs cannot contain whitespace.".to_string());
    }

    let shorthand_parts: Vec<&str> = source.split('/').collect();
    if shorthand_parts.len() == 2
        && valid_shorthand_part(shorthand_parts[0])
        && valid_shorthand_part(shorthand_parts[1].trim_end_matches(".git"))
    {
        return Ok(CloneSource {
            url: format!(
                "https://github.com/{}/{}.git",
                shorthand_parts[0],
                shorthand_parts[1].trim_end_matches(".git")
            ),
            name: repo_name_from_path(source)
                .ok_or_else(|| "Could not determine a folder name.".to_string())?,
        });
    }

    if source.starts_with("git@")
        || (source.contains('@')
            && source.contains(':')
            && !source.contains("://")
            && !source.starts_with('/'))
    {
        let (_, path) = source
            .split_once(':')
            .ok_or_else(|| "Invalid SSH repository URL.".to_string())?;
        let name = repo_name_from_path(path)
            .ok_or_else(|| "Could not determine a folder name.".to_string())?;
        return Ok(CloneSource {
            url: source.to_string(),
            name,
        });
    }

    let normalized;
    let url_text = if source.contains("://") {
        source
    } else if source.starts_with("github.com/")
        || source
            .split('/')
            .next()
            .map(|first| first.contains('.'))
            .unwrap_or(false)
    {
        normalized = format!("https://{source}");
        &normalized
    } else {
        return Err("Use a Git URL or GitHub owner/repository shorthand.".to_string());
    };

    let parsed = url::Url::parse(url_text).map_err(|_| "Invalid repository URL.".to_string())?;
    if !matches!(parsed.scheme(), "https" | "http" | "ssh" | "git") {
        return Err("Only HTTP(S), SSH, and Git repository URLs are supported.".to_string());
    }
    if parsed
        .host_str()
        .map(|host| host.trim_matches('.').is_empty())
        .unwrap_or(true)
    {
        return Err("Repository URL is missing a host.".to_string());
    }
    // A GitHub page URL such as github.com/owner/repo/tree/main names the
    // repository in its first two segments; clone the repository itself.
    let host = parsed.host_str().unwrap_or_default().to_lowercase();
    if matches!(parsed.scheme(), "https" | "http")
        && (host == "github.com" || host == "www.github.com")
    {
        let segments: Vec<&str> = parsed
            .path_segments()
            .map(|segments| segments.filter(|segment| !segment.is_empty()).collect())
            .unwrap_or_default();
        if segments.len() >= 2
            && valid_shorthand_part(segments[0])
            && valid_shorthand_part(segments[1].trim_end_matches(".git"))
        {
            let repo = segments[1].trim_end_matches(".git");
            return Ok(CloneSource {
                url: format!("https://github.com/{}/{repo}.git", segments[0]),
                name: repo.to_string(),
            });
        }
    }
    let name = repo_name_from_path(parsed.path())
        .ok_or_else(|| "Could not determine a folder name.".to_string())?;
    Ok(CloneSource {
        url: url_text.to_string(),
        name,
    })
}

/// How far a clone has got, from Git's `--progress` output.
#[derive(Debug, Clone, PartialEq)]
pub struct CloneStage {
    pub phase: String,
    /// Overall progress from 0 to 1, across all phases.
    pub fraction: f32,
}

/// Reads one line of `git clone --progress` output, such as
/// `Receiving objects:  45% (450/1000), 1.20 MiB | 2.00 MiB/s`. Downloading
/// dominates a clone, so it gets most of the bar.
pub fn parse_clone_stage(line: &str) -> Option<CloneStage> {
    let line = line.trim().strip_prefix("remote: ").unwrap_or(line.trim());
    let (phase, rest) = line.split_once(':')?;
    let percent: f32 = rest.trim_start().split('%').next()?.trim().parse().ok()?;
    let share = (percent / 100.0).clamp(0.0, 1.0);
    let (start, span) = match phase {
        "Enumerating objects" | "Counting objects" | "Compressing objects" => (0.0, 0.05),
        "Receiving objects" => (0.05, 0.75),
        "Resolving deltas" => (0.8, 0.15),
        "Updating files" => (0.95, 0.05),
        _ => return None,
    };
    Some(CloneStage {
        phase: phase.to_string(),
        fraction: start + span * share,
    })
}

/// Clones one repository into a new folder under `root`, reporting progress
/// as Git sends it. Existing folders are never touched.
pub fn clone_repository<F>(root: &str, source: &str, mut progress: F) -> CloneRepoResult
where
    F: FnMut(CloneStage),
{
    let failed = |name: Option<String>, message: String| CloneRepoResult {
        source: source.to_string(),
        name,
        path: None,
        state: "failed".to_string(),
        message,
    };
    let root_path = PathBuf::from(root);
    if !root_path.is_dir() {
        return failed(None, "Choose an existing destination folder.".to_string());
    }
    if root_path.join(".git").exists() {
        return failed(
            None,
            "Choose a parent folder, not a folder that is itself a Git repository.".to_string(),
        );
    }
    let parsed = match parse_clone_source(source) {
        Ok(parsed) => parsed,
        Err(error) => return failed(None, error),
    };
    let destination = root_path.join(&parsed.name);
    let destination_text = destination.to_string_lossy().to_string();
    if destination.exists() {
        return CloneRepoResult {
            source: source.to_string(),
            name: Some(parsed.name),
            path: Some(destination_text),
            state: "skipped".to_string(),
            message: "Destination already exists; nothing was changed.".to_string(),
        };
    }

    let args: Vec<OsString> = vec![
        OsString::from("clone"),
        OsString::from("--progress"),
        OsString::from("--"),
        OsString::from(&parsed.url),
        destination.as_os_str().to_os_string(),
    ];
    let mut last_percent = None;
    let outcome = run_git_streaming(&args, CLONE_TIMEOUT, |line| {
        if let Some(stage) = parse_clone_stage(line) {
            // Git repaints many times a second; only whole-percent changes matter.
            let percent = (stage.fraction * 100.0) as u32;
            if last_percent != Some(percent) {
                last_percent = Some(percent);
                progress(stage);
            }
        }
    });
    match outcome {
        Ok(output) if output.success => CloneRepoResult {
            source: source.to_string(),
            name: Some(parsed.name),
            path: Some(destination_text),
            state: "cloned".to_string(),
            message: "Cloned successfully.".to_string(),
        },
        Ok(output) => {
            let detail = output_detail(&output);
            failed(
                Some(parsed.name),
                if detail.is_empty() {
                    "Git clone failed.".to_string()
                } else {
                    detail
                },
            )
        }
        Err(error) => failed(Some(parsed.name), error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_shorthand_and_urls() {
        let shorthand = parse_clone_source("openai/codex").unwrap();
        assert_eq!(shorthand.url, "https://github.com/openai/codex.git");
        assert_eq!(shorthand.name, "codex");

        let https = parse_clone_source("https://github.com/openai/codex.git").unwrap();
        assert_eq!(https.name, "codex");

        let ssh = parse_clone_source("git@github.com:openai/codex.git").unwrap();
        assert_eq!(ssh.name, "codex");

        let page = parse_clone_source("https://github.com/openai/codex/tree/main/docs").unwrap();
        assert_eq!(page.url, "https://github.com/openai/codex.git");
        assert_eq!(page.name, "codex");

        let bare_host = parse_clone_source("github.com/openai/codex").unwrap();
        assert_eq!(bare_host.name, "codex");
    }

    #[test]
    fn rejects_bad_clone_sources() {
        assert!(parse_clone_source("").is_err());
        assert!(parse_clone_source("https://github.com/").is_err());
        assert!(parse_clone_source("../escape").is_err());
        assert!(parse_clone_source("not a url").is_err());
    }

    #[test]
    fn pull_skips_dirty_repositories_without_touching_them() {
        let directory = std::env::temp_dir().join(format!(
            "staring-git-sync-test-{}-dirty",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        let repository = Repository::init(&directory).unwrap();
        fs::write(directory.join("README.md"), "hello\n").unwrap();
        let mut index = repository.index().unwrap();
        index.add_path(Path::new("README.md")).unwrap();
        index.write().unwrap();
        let tree_id = index.write_tree().unwrap();
        let tree = repository.find_tree(tree_id).unwrap();
        let signature = git2::Signature::now("Test", "test@example.com").unwrap();
        repository
            .commit(Some("HEAD"), &signature, &signature, "Initial", &tree, &[])
            .unwrap();
        fs::write(directory.join("README.md"), "changed\n").unwrap();

        let result = pull_repository(&directory);
        assert_eq!(result.state, "skipped");
        assert!(result.message.contains("uncommitted"));
        assert_eq!(
            fs::read_to_string(directory.join("README.md")).unwrap(),
            "changed\n"
        );
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn pull_proceeds_when_only_untracked_files_are_present() {
        let directory = test_directory("untracked");
        let remote_path = directory.join("remote.git");
        let local_path = directory.join("local");
        let other_path = directory.join("other");
        Repository::init_bare(&remote_path).unwrap();
        Repository::clone(remote_path.to_str().unwrap(), &local_path).unwrap();
        commit_file(&local_path, "one\n", "One");
        push_head(&local_path);
        Repository::clone(remote_path.to_str().unwrap(), &other_path).unwrap();
        commit_file(&other_path, "two\n", "Two");
        push_head(&other_path);

        fs::write(local_path.join("scratch.txt"), "mine\n").unwrap();
        fs::create_dir_all(local_path.join(".strategy")).unwrap();
        fs::write(local_path.join(".strategy/notes.md"), "notes\n").unwrap();
        let result = pull_repository(&local_path);
        assert_eq!(result.state, "updated", "{}", result.message);
        assert_eq!(read_checkout(&local_path.join("README.md")), "two\n");
        assert_eq!(
            fs::read_to_string(local_path.join("scratch.txt")).unwrap(),
            "mine\n"
        );
        let _ = fs::remove_dir_all(&directory);
    }

    fn commit_file(repository_path: &Path, contents: &str, message: &str) -> git2::Oid {
        let repository = Repository::open(repository_path).unwrap();
        fs::write(repository_path.join("README.md"), contents).unwrap();
        let mut index = repository.index().unwrap();
        index.add_path(Path::new("README.md")).unwrap();
        index.write().unwrap();
        let tree_id = index.write_tree().unwrap();
        let tree = repository.find_tree(tree_id).unwrap();
        let signature = git2::Signature::now("Test", "test@example.com").unwrap();
        let parent = repository
            .head()
            .ok()
            .and_then(|head| head.peel_to_commit().ok());
        let parents: Vec<&git2::Commit<'_>> = parent.iter().collect();
        repository
            .commit(
                Some("HEAD"),
                &signature,
                &signature,
                message,
                &tree,
                &parents,
            )
            .unwrap()
    }

    fn push_head(repository_path: &Path) {
        let args: Vec<OsString> = vec![
            OsString::from("-C"),
            repository_path.as_os_str().to_os_string(),
            OsString::from("push"),
            OsString::from("--quiet"),
            OsString::from("--set-upstream"),
            OsString::from("origin"),
            OsString::from("HEAD"),
        ];
        let output = run_git(&args, Duration::from_secs(30)).unwrap();
        assert!(output.success, "{}", output_detail(&output));
    }

    /// A checked-out file's text with Windows line endings undone, since Git
    /// for Windows converts them on checkout by default.
    fn read_checkout(path: &Path) -> String {
        fs::read_to_string(path).unwrap().replace("\r\n", "\n")
    }

    fn test_directory(name: &str) -> PathBuf {
        let directory = std::env::temp_dir().join(format!(
            "staring-git-sync-test-{}-{name}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        directory
    }

    #[test]
    fn fast_forwards_clean_branch_and_refuses_diverged_history() {
        let directory = test_directory("history");
        let remote_path = directory.join("remote.git");
        let seed_path = directory.join("seed");
        let local_path = directory.join("local");
        let other_path = directory.join("other");
        Repository::init_bare(&remote_path).unwrap();
        Repository::clone(remote_path.to_str().unwrap(), &seed_path).unwrap();
        commit_file(&seed_path, "one\n", "One");
        push_head(&seed_path);
        Repository::clone(remote_path.to_str().unwrap(), &local_path).unwrap();
        Repository::clone(remote_path.to_str().unwrap(), &other_path).unwrap();

        commit_file(&other_path, "two\n", "Two");
        push_head(&other_path);
        let local = local_path.to_string_lossy().to_string();
        let fetched = fetch_repositories(&[local.clone(), local.clone()], |_, _, _| {}).unwrap();
        assert_eq!(fetched.results.len(), 1);
        assert_eq!(fetched.incoming, 1, "{}", fetched.results[0].message);
        assert_eq!(fetched.results[0].status.as_ref().unwrap().behind, 1);
        assert_eq!(
            read_checkout(&local_path.join("README.md")),
            "one\n",
            "fetch must not touch the working tree"
        );

        let updated = pull_repositories(&[local], |_, _, _| {}).unwrap();
        assert_eq!(updated.updated, 1, "{}", updated.results[0].message);
        assert_eq!(updated.results[0].status.as_ref().unwrap().behind, 0);
        assert_eq!(read_checkout(&local_path.join("README.md")), "two\n");

        commit_file(&local_path, "local\n", "Local");
        commit_file(&other_path, "remote\n", "Remote");
        push_head(&other_path);
        let local_head_before = head_oid(&local_path);
        let diverged = pull_repository(&local_path);
        assert_eq!(diverged.state, "failed", "{}", diverged.message);
        assert!(diverged.message.contains("history"));
        assert_eq!(head_oid(&local_path), local_head_before);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn git_path_includes_the_folder_git_was_found_in() {
        let path = git_path().expect("a PATH for Git");
        let folders: Vec<PathBuf> = std::env::split_paths(path).collect();
        if let Some(parent) = Path::new(git_binary())
            .parent()
            .filter(|parent| parent.is_dir())
        {
            assert!(folders.iter().any(|folder| folder == parent));
        }
    }

    #[test]
    fn reads_clone_progress_lines() {
        let receiving =
            parse_clone_stage("Receiving objects:  50% (500/1000), 1.20 MiB | 2.00 MiB/s").unwrap();
        assert_eq!(receiving.phase, "Receiving objects");
        assert!((receiving.fraction - 0.425).abs() < 1e-6);
        let counting = parse_clone_stage("remote: Counting objects: 100% (10/10), done.").unwrap();
        assert!((counting.fraction - 0.05).abs() < 1e-6);
        let done = parse_clone_stage("Updating files: 100% (3/3), done.").unwrap();
        assert!((done.fraction - 1.0).abs() < 1e-6);
        assert!(parse_clone_stage("Cloning into 'codex'...").is_none());
        assert!(parse_clone_stage("fatal: repository not found").is_none());
    }

    #[test]
    fn clone_leaves_existing_folders_and_reports_bad_sources() {
        let directory = test_directory("clone-existing");
        fs::create_dir_all(directory.join("codex")).unwrap();
        let root = directory.to_str().unwrap();
        let skipped = clone_repository(root, "openai/codex", |_| {});
        assert_eq!(skipped.state, "skipped");
        assert_eq!(skipped.name.as_deref(), Some("codex"));
        let invalid = clone_repository(root, "not a url", |_| {});
        assert_eq!(invalid.state, "failed");
        let missing = clone_repository(
            directory.join("missing").to_str().unwrap(),
            "openai/codex",
            |_| {},
        );
        assert_eq!(missing.state, "failed");
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn streams_git_progress_and_keeps_errors() {
        let directory = test_directory("clone-stream");
        let remote_path = directory.join("remote.git");
        let seed_path = directory.join("seed");
        Repository::init_bare(&remote_path).unwrap();
        Repository::clone(remote_path.to_str().unwrap(), &seed_path).unwrap();
        commit_file(&seed_path, "one\n", "One");
        push_head(&seed_path);

        let args = |destination: &Path| -> Vec<OsString> {
            vec![
                OsString::from("clone"),
                OsString::from("--progress"),
                OsString::from("--no-local"),
                OsString::from("--"),
                remote_path.as_os_str().to_os_string(),
                destination.as_os_str().to_os_string(),
            ]
        };
        let mut stages = Vec::new();
        let output = run_git_streaming(&args(&directory.join("copy")), CLONE_TIMEOUT, |line| {
            if let Some(stage) = parse_clone_stage(line) {
                stages.push(stage);
            }
        })
        .unwrap();
        assert!(output.success, "{}", output.stderr);
        assert!(directory.join("copy").join("README.md").exists());
        assert!(!stages.is_empty());
        assert!(
            stages
                .iter()
                .all(|stage| (0.0..=1.0).contains(&stage.fraction))
        );
        assert!(!output.stderr.contains('%'));

        let failure =
            run_git_streaming(&args(&directory.join("copy")), CLONE_TIMEOUT, |_| {}).unwrap();
        assert!(!failure.success);
        assert!(output_detail(&failure).contains("already exists"));
        let _ = fs::remove_dir_all(&directory);
    }
}
