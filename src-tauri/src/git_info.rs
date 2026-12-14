//! Read-only inspection of Git repositories: working tree state, upstream
//! tracking, commit activity, and the history shown in the detail view.

use crate::models::{
    ACTIVITY_WEEKS, BranchInfo, CommitEntry, CommitInfo, FileChange, GitRepoStatus, RemoteInfo,
};
use git2::{BranchType, Repository, Signature, Sort, Status, StatusOptions};
use std::path::Path;

pub const WEEK_SECS: i64 = 7 * 24 * 60 * 60;
/// 1970-01-05 00:00 UTC, the first Monday after the Unix epoch.
const FIRST_MONDAY: i64 = 4 * 24 * 60 * 60;
/// Upper bound on commits read per repository while building activity.
const MAX_HISTORY_COMMITS: usize = 5000;
/// Commits checked for the user's identity even when they predate the window.
const OWNERSHIP_SAMPLE: usize = 400;
const MAX_CHANGES: usize = 400;
const MAX_BRANCHES: usize = 100;
/// Branches beyond this count skip the (comparatively costly) ahead/behind walk.
const MAX_BRANCH_COMPARISONS: usize = 40;

/// Start of the Monday-based UTC week containing `timestamp`.
pub fn week_start(timestamp: i64) -> i64 {
    FIRST_MONDAY + (timestamp - FIRST_MONDAY).div_euclid(WEEK_SECS) * WEEK_SECS
}

#[derive(Debug, Clone, Default)]
pub struct GitInspection {
    pub has_commits: bool,
    pub branch: Option<String>,
    pub commit: Option<CommitInfo>,
    pub detached: bool,
    pub dirty: bool,
    pub conflicted: bool,
    pub status_readable: bool,
    pub has_upstream: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: u32,
    pub untracked: u32,
    pub stashes: u32,
    pub last_fetched_at: Option<i64>,
}

fn status_options() -> StatusOptions {
    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(false)
        .exclude_submodules(true);
    options
}

fn is_untracked_only(status: Status) -> bool {
    status == Status::WT_NEW
}

impl GitInspection {
    pub fn from_repository(repository: &mut Repository) -> Self {
        let mut inspection = Self::read(repository);
        let mut stashes = 0u32;
        let _ = repository.stash_foreach(|_, _, _| {
            stashes += 1;
            true
        });
        inspection.stashes = stashes;
        inspection
    }

    fn read(repository: &Repository) -> Self {
        let head = repository.head().ok();
        let has_commits = head.is_some();
        let detached = repository.head_detached().unwrap_or(false);
        let branch = if detached {
            None
        } else {
            head.as_ref()
                .and_then(|reference| reference.shorthand())
                .map(|name| name.to_string())
                .or_else(|| unborn_branch_name(repository))
        };
        let commit = head
            .as_ref()
            .and_then(|reference| reference.peel_to_commit().ok())
            .map(|commit| CommitInfo {
                message: commit
                    .summary()
                    .unwrap_or_default()
                    .chars()
                    .take(180)
                    .collect(),
                author: commit.author().name().unwrap_or("Unknown").to_string(),
                timestamp: commit.time().seconds(),
            });
        let mut inspection = Self {
            has_commits,
            branch,
            commit,
            detached,
            status_readable: true,
            ..Self::default()
        };

        match repository.statuses(Some(&mut status_options())) {
            Ok(statuses) => {
                for entry in statuses.iter() {
                    let status = entry.status();
                    if status.is_empty() || status.contains(Status::IGNORED) {
                        continue;
                    }
                    if status.contains(Status::CONFLICTED) {
                        inspection.conflicted = true;
                    }
                    if is_untracked_only(status) {
                        inspection.untracked += 1;
                    } else {
                        inspection.changes += 1;
                    }
                }
                inspection.dirty = inspection.changes + inspection.untracked > 0;
            }
            Err(_) => inspection.status_readable = false,
        }

        if !inspection.detached
            && let Some(branch_name) = inspection.branch.as_deref()
            && let Ok(local_branch) = repository.find_branch(branch_name, BranchType::Local)
            && let Ok(upstream_branch) = local_branch.upstream()
        {
            inspection.has_upstream = true;
            inspection.upstream = upstream_branch
                .name()
                .ok()
                .flatten()
                .map(|name| name.to_string());
            if let (Some(local), Some(upstream)) = (
                head.as_ref().and_then(|reference| reference.target()),
                upstream_branch.get().target(),
            ) && let Ok((ahead, behind)) = repository.graph_ahead_behind(local, upstream)
            {
                inspection.ahead = ahead as u32;
                inspection.behind = behind as u32;
            }
        }
        inspection.last_fetched_at = last_fetched_at(repository, inspection.upstream.as_deref());

        inspection
    }

    pub fn from_path(path: &Path) -> Result<Self, String> {
        let mut repository = Repository::open(path)
            .map_err(|error| format!("Could not open Git repository: {error}"))?;
        Ok(Self::from_repository(&mut repository))
    }

    pub fn status(&self) -> GitRepoStatus {
        GitRepoStatus {
            dirty: self.dirty,
            conflicted: self.conflicted,
            detached: self.detached,
            has_upstream: self.has_upstream,
            upstream: self.upstream.clone(),
            ahead: self.ahead,
            behind: self.behind,
            changes: self.changes,
            untracked: self.untracked,
            stashes: self.stashes,
            last_fetched_at: self.last_fetched_at,
        }
    }
}

/// When the repository last heard from its remote: Git rewrites `FETCH_HEAD`
/// on every fetch and pull, and a fresh clone has only the reflog of the
/// branch it tracks. Both live in the shared directory of linked worktrees.
fn last_fetched_at(repository: &Repository, upstream: Option<&str>) -> Option<i64> {
    let common = repository.commondir();
    let mut candidates = vec![common.join("FETCH_HEAD")];
    if let Some(upstream) = upstream {
        candidates.push(common.join("logs/refs/remotes").join(upstream));
    }
    candidates
        .iter()
        .filter_map(|path| std::fs::metadata(path).ok()?.modified().ok())
        .filter_map(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs() as i64)
        .max()
}

/// The branch name of a repository whose HEAD points at a branch with no commits yet.
fn unborn_branch_name(repository: &Repository) -> Option<String> {
    let head = repository.find_reference("HEAD").ok()?;
    let target = head.symbolic_target()?;
    target.strip_prefix("refs/heads/").map(str::to_string)
}

/// The remote URL that best identifies a repository: `origin`, else the first remote.
pub fn primary_remote_url(repository: &Repository) -> Option<String> {
    if let Some(url) = repository
        .find_remote("origin")
        .ok()
        .and_then(|remote| remote.url().map(str::to_string))
    {
        return Some(url);
    }
    let names = repository.remotes().ok()?;
    names.iter().flatten().find_map(|name| {
        repository
            .find_remote(name)
            .ok()
            .and_then(|remote| remote.url().map(str::to_string))
    })
}

/// The user's Git identity as configured for a repository (local, then global).
#[derive(Debug, Clone, Default)]
pub struct Identity {
    email: Option<String>,
    name: Option<String>,
}

impl Identity {
    pub fn for_repository(repository: &Repository) -> Self {
        let Ok(config) = repository.config() else {
            return Self::default();
        };
        let clean = |value: Result<String, git2::Error>| {
            value
                .ok()
                .map(|value| value.trim().to_lowercase())
                .filter(|value| !value.is_empty())
        };
        Self {
            email: clean(config.get_string("user.email")),
            name: clean(config.get_string("user.name")),
        }
    }

    #[cfg(test)]
    pub fn new(email: &str, name: &str) -> Self {
        Self {
            email: Some(email.to_lowercase()),
            name: Some(name.to_lowercase()),
        }
    }

    pub fn matches(&self, signature: &Signature<'_>) -> bool {
        let email_matches = match (&self.email, signature.email()) {
            (Some(mine), Some(theirs)) => theirs.trim().eq_ignore_ascii_case(mine),
            _ => false,
        };
        let name_matches = match (&self.name, signature.name()) {
            (Some(mine), Some(theirs)) => theirs.trim().eq_ignore_ascii_case(mine),
            _ => false,
        };
        email_matches || name_matches
    }
}

#[derive(Debug, Clone, Default)]
pub struct History {
    pub activity: Vec<u32>,
    pub activity_week: i64,
    /// Oldest commit time counted when the walk stopped early inside the
    /// window; zero when the window was counted in full.
    pub cutoff: i64,
    pub mine: bool,
}

/// Weekly commit counts for the last [`ACTIVITY_WEEKS`] weeks on HEAD, and
/// whether recent history includes commits by `identity`.
pub fn history(repository: &Repository, identity: &Identity, now: i64) -> History {
    history_limited(repository, identity, now, MAX_HISTORY_COMMITS)
}

fn history_limited(
    repository: &Repository,
    identity: &Identity,
    now: i64,
    limit: usize,
) -> History {
    let last_week = week_start(now);
    let window_start = last_week - (ACTIVITY_WEEKS as i64 - 1) * WEEK_SECS;
    let mut result = History {
        activity: vec![0; ACTIVITY_WEEKS],
        activity_week: last_week,
        cutoff: 0,
        mine: false,
    };
    let mut oldest_counted = i64::MAX;
    let Ok(mut walk) = repository.revwalk() else {
        return result;
    };
    if walk.push_head().is_err() || walk.set_sorting(Sort::TIME).is_err() {
        return result;
    }
    for (index, oid) in walk.enumerate() {
        if index >= limit {
            // Sorted by time, so everything older than this is uncounted.
            if oldest_counted >= window_start && oldest_counted != i64::MAX {
                result.cutoff = oldest_counted;
            }
            break;
        }
        let Ok(oid) = oid else {
            break;
        };
        let Ok(commit) = repository.find_commit(oid) else {
            continue;
        };
        let time = commit.time().seconds();
        oldest_counted = oldest_counted.min(time);
        if time >= window_start {
            let bucket = ((week_start(time) - window_start) / WEEK_SECS) as usize;
            result.activity[bucket.min(ACTIVITY_WEEKS - 1)] += 1;
        }
        if !result.mine && identity.matches(&commit.author()) {
            result.mine = true;
        }
        if time < window_start && (result.mine || index >= OWNERSHIP_SAMPLE) {
            break;
        }
    }
    result
}

pub fn recent_commits(
    repository: &Repository,
    identity: &Identity,
    limit: usize,
) -> Vec<CommitEntry> {
    let Ok(mut walk) = repository.revwalk() else {
        return Vec::new();
    };
    if walk.push_head().is_err() || walk.set_sorting(Sort::TIME).is_err() {
        return Vec::new();
    }
    walk.take(limit)
        .filter_map(|oid| oid.ok())
        .filter_map(|oid| repository.find_commit(oid).ok())
        .map(|commit| {
            let author = commit.author();
            CommitEntry {
                id: commit.id().to_string().chars().take(8).collect(),
                summary: commit
                    .summary()
                    .unwrap_or_default()
                    .chars()
                    .take(240)
                    .collect(),
                author: author.name().unwrap_or("Unknown").to_string(),
                timestamp: commit.time().seconds(),
                mine: identity.matches(&author),
            }
        })
        .collect()
}

fn change_kind(status: Status) -> &'static str {
    if status.contains(Status::CONFLICTED) {
        "conflicted"
    } else if is_untracked_only(status) {
        "untracked"
    } else if status.intersects(Status::INDEX_NEW) {
        "added"
    } else if status.intersects(Status::INDEX_DELETED | Status::WT_DELETED) {
        "deleted"
    } else if status.intersects(Status::INDEX_RENAMED | Status::WT_RENAMED) {
        "renamed"
    } else if status.intersects(Status::INDEX_TYPECHANGE | Status::WT_TYPECHANGE) {
        "typechange"
    } else {
        "modified"
    }
}

pub fn working_tree_changes(repository: &Repository) -> Vec<FileChange> {
    let Ok(statuses) = repository.statuses(Some(&mut status_options())) else {
        return Vec::new();
    };
    let staged_bits = Status::INDEX_NEW
        | Status::INDEX_MODIFIED
        | Status::INDEX_DELETED
        | Status::INDEX_RENAMED
        | Status::INDEX_TYPECHANGE;
    let mut changes: Vec<FileChange> = statuses
        .iter()
        .filter(|entry| !entry.status().is_empty() && !entry.status().contains(Status::IGNORED))
        .take(MAX_CHANGES)
        .map(|entry| {
            let status = entry.status();
            FileChange {
                path: entry.path().unwrap_or_default().to_string(),
                kind: change_kind(status).to_string(),
                staged: status.intersects(staged_bits),
            }
        })
        .collect();
    let order = |kind: &str| match kind {
        "conflicted" => 0,
        "untracked" => 2,
        _ => 1,
    };
    changes.sort_by(|left, right| {
        order(&left.kind)
            .cmp(&order(&right.kind))
            .then_with(|| left.path.cmp(&right.path))
    });
    changes
}

pub fn local_branches(repository: &Repository) -> Vec<BranchInfo> {
    let Ok(branches) = repository.branches(Some(BranchType::Local)) else {
        return Vec::new();
    };
    let mut result: Vec<BranchInfo> = Vec::new();
    for (branch, _) in branches.flatten().take(MAX_BRANCHES) {
        let Some(name) = branch.name().ok().flatten().map(str::to_string) else {
            continue;
        };
        let tip = branch.get().target();
        let timestamp = branch
            .get()
            .peel_to_commit()
            .map(|commit| commit.time().seconds())
            .unwrap_or(0);
        let upstream = branch.upstream().ok();
        let upstream_name = upstream
            .as_ref()
            .and_then(|upstream| upstream.name().ok().flatten().map(str::to_string));
        let mut info = BranchInfo {
            name,
            current: branch.is_head(),
            upstream: upstream_name,
            ahead: 0,
            behind: 0,
            timestamp,
        };
        if (result.len() < MAX_BRANCH_COMPARISONS || info.current)
            && let (Some(local), Some(remote)) = (
                tip,
                upstream
                    .as_ref()
                    .and_then(|upstream| upstream.get().target()),
            )
            && let Ok((ahead, behind)) = repository.graph_ahead_behind(local, remote)
        {
            info.ahead = ahead as u32;
            info.behind = behind as u32;
        }
        result.push(info);
    }
    result.sort_by(|left, right| {
        right
            .current
            .cmp(&left.current)
            .then_with(|| right.timestamp.cmp(&left.timestamp))
    });
    result
}

pub fn remotes(repository: &Repository) -> Vec<RemoteInfo> {
    let Ok(names) = repository.remotes() else {
        return Vec::new();
    };
    names
        .iter()
        .flatten()
        .filter_map(|name| {
            let remote = repository.find_remote(name).ok()?;
            Some(RemoteInfo {
                name: name.to_string(),
                url: remote.url().unwrap_or_default().to_string(),
            })
        })
        .collect()
}

#[cfg(test)]
pub mod test_support {
    use git2::{Repository, Signature, Time};
    use std::fs;
    use std::path::Path;

    /// Commits `contents` to README.md with the given author and time.
    pub fn commit_at(
        repository_path: &Path,
        contents: &str,
        message: &str,
        author: (&str, &str),
        seconds: i64,
    ) -> git2::Oid {
        let repository = Repository::open(repository_path).unwrap();
        fs::write(repository_path.join("README.md"), contents).unwrap();
        let mut index = repository.index().unwrap();
        index.add_path(Path::new("README.md")).unwrap();
        index.write().unwrap();
        let tree_id = index.write_tree().unwrap();
        let tree = repository.find_tree(tree_id).unwrap();
        let signature = Signature::new(author.0, author.1, &Time::new(seconds, 0)).unwrap();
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
}

#[cfg(test)]
mod tests {
    use super::test_support::commit_at;
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn temp_repo(name: &str) -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("staring-git-info-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        Repository::init(&directory).unwrap();
        directory
    }

    #[test]
    fn weeks_start_on_monday_utc() {
        // 2026-12-13 12:00 UTC is a Sunday; its week starts Monday 2026-12-07.
        assert_eq!(week_start(1_797_163_200), 1_796_601_600);
        // A Monday at midnight starts its own week.
        assert_eq!(week_start(1_796_601_600), 1_796_601_600);
        assert_eq!(week_start(FIRST_MONDAY - 1), FIRST_MONDAY - WEEK_SECS);
    }

    #[test]
    fn history_buckets_recent_commits_and_detects_identity() {
        let directory = temp_repo("history");
        let now = 1_797_163_200;
        let me = ("Ada", "ada@example.com");
        let other = ("Grace", "grace@example.com");
        commit_at(&directory, "a", "old", other, now - 400 * 24 * 3600);
        commit_at(&directory, "b", "this week", other, now - 3600);
        commit_at(&directory, "c", "last week", me, now - 7 * 24 * 3600);
        commit_at(&directory, "d", "today", other, now - 60);

        let repository = Repository::open(&directory).unwrap();
        let result = history(
            &repository,
            &Identity::new("ADA@example.com", "Someone"),
            now,
        );
        assert_eq!(result.activity.len(), ACTIVITY_WEEKS);
        assert_eq!(result.activity[ACTIVITY_WEEKS - 1], 2);
        assert_eq!(result.activity[ACTIVITY_WEEKS - 2], 1);
        assert_eq!(result.activity.iter().sum::<u32>(), 3);
        assert_eq!(result.activity_week, week_start(now));
        assert!(result.mine);

        let stranger = history(&repository, &Identity::new("x@example.com", "X"), now);
        assert!(!stranger.mine);

        let commits = recent_commits(&repository, &Identity::new("ada@example.com", "Ada"), 2);
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].summary, "today");
        assert!(!commits[0].mine);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn history_marks_where_a_capped_walk_stopped() {
        let directory = temp_repo("history-cap");
        let now = 1_797_163_200;
        let day = 24 * 3600;
        let who = ("Ada", "ada@example.com");
        commit_at(&directory, "a", "older", who, now - 30 * day);
        commit_at(&directory, "b", "middle", who, now - 20 * day);
        commit_at(&directory, "c", "recent", who, now - 10 * day);
        let repository = Repository::open(&directory).unwrap();
        let identity = Identity::default();

        let capped = history_limited(&repository, &identity, now, 2);
        assert_eq!(capped.activity.iter().sum::<u32>(), 2);
        assert_eq!(capped.cutoff, now - 20 * day);

        let full = history_limited(&repository, &identity, now, 10);
        assert_eq!(full.activity.iter().sum::<u32>(), 3);
        assert_eq!(full.cutoff, 0);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn inspection_counts_changes_untracked_and_stashes() {
        let directory = temp_repo("inspection");
        commit_at(
            &directory,
            "one",
            "initial",
            ("A", "a@example.com"),
            1_700_000_000,
        );
        fs::write(directory.join("README.md"), "changed").unwrap();
        fs::write(directory.join("new.txt"), "new").unwrap();
        fs::create_dir_all(directory.join("folder")).unwrap();
        fs::write(directory.join("folder/a.txt"), "a").unwrap();
        fs::write(directory.join("folder/b.txt"), "b").unwrap();

        let inspection = GitInspection::from_path(&directory).unwrap();
        assert!(inspection.dirty);
        assert_eq!(inspection.changes, 1);
        assert_eq!(inspection.untracked, 2);
        assert_eq!(inspection.stashes, 0);
        assert!(!inspection.has_upstream);

        let repository = Repository::open(&directory).unwrap();
        let changes = working_tree_changes(&repository);
        let kinds: Vec<(&str, &str)> = changes
            .iter()
            .map(|change| (change.path.as_str(), change.kind.as_str()))
            .collect();
        assert_eq!(
            kinds,
            vec![
                ("README.md", "modified"),
                ("folder/", "untracked"),
                ("new.txt", "untracked")
            ]
        );

        let mut repository = Repository::open(&directory).unwrap();
        let signature = Signature::now("A", "a@example.com").unwrap();
        repository.stash_save(&signature, "wip", None).unwrap();
        let inspection = GitInspection::from_path(&directory).unwrap();
        assert_eq!(inspection.stashes, 1);
        assert_eq!(inspection.changes, 0);
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn unborn_repositories_report_their_branch() {
        let directory = temp_repo("unborn");
        let inspection = GitInspection::from_path(&directory).unwrap();
        assert!(!inspection.has_commits);
        assert!(inspection.branch.is_some());
        let repository = Repository::open(&directory).unwrap();
        assert!(
            history(&repository, &Identity::default(), 1_797_163_200)
                .activity
                .iter()
                .all(|count| *count == 0)
        );
        let _ = fs::remove_dir_all(&directory);
    }
}
