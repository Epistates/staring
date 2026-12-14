use serde::{Deserialize, Deserializer, Serialize};

/// Number of weekly buckets in a repository's activity histogram.
fn is_zero(value: &i64) -> bool {
    *value == 0
}

pub const ACTIVITY_WEEKS: usize = 52;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LanguageStat {
    pub name: String,
    pub color: String,
    pub bytes: u64,
    pub percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitRemote {
    pub url: String,
    pub host: String,
    pub owner: Option<String>,
    pub repo: Option<String>,
}

impl GitRemote {
    pub fn full_name(&self) -> Option<String> {
        match (&self.owner, &self.repo) {
            (Some(owner), Some(repo)) if self.is_github() => Some(format!("{owner}/{repo}")),
            _ => None,
        }
    }

    pub fn is_github(&self) -> bool {
        self.host.eq_ignore_ascii_case("github.com")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub message: String,
    pub author: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub dirty: bool,
    pub conflicted: bool,
    pub detached: bool,
    pub has_upstream: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    /// Tracked files with staged or unstaged changes.
    #[serde(default)]
    pub changes: u32,
    /// Untracked files and folders (folders count once).
    #[serde(default)]
    pub untracked: u32,
    #[serde(default)]
    pub stashes: u32,
    /// When the repository last fetched from its remote, in Unix seconds.
    /// Ahead and behind counts are only as fresh as this.
    #[serde(default)]
    pub last_fetched_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RepoSummary {
    pub id: String,
    pub name: String,
    pub path: String,
    pub relative_path: String,
    pub description: Option<String>,
    pub summary: Option<String>,
    pub readme_path: Option<String>,
    pub languages: Vec<LanguageStat>,
    pub primary_language: Option<String>,
    pub frameworks: Vec<String>,
    pub keywords: Vec<String>,
    pub tags: Vec<String>,
    pub manifest: Option<String>,
    pub remote: Option<GitRemote>,
    pub branch: Option<String>,
    #[serde(default)]
    pub git_status: GitRepoStatus,
    pub last_commit: Option<CommitInfo>,
    pub last_modified: i64,
    pub stars: Option<u32>,
    pub is_starred: bool,
    pub github: Option<GitHubRepo>,
    /// Commits per week, oldest first. The last bucket is the week that
    /// starts at `activity_week`.
    #[serde(default)]
    pub activity: Vec<u32>,
    /// Unix seconds of the Monday 00:00 UTC that starts the last activity bucket.
    #[serde(default)]
    pub activity_week: i64,
    /// When history was too long to count in full: Unix seconds of the oldest
    /// commit counted. Weeks before it are unknown, not empty. Zero when the
    /// whole window was counted.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub activity_cutoff: i64,
    /// Whether recent history contains commits by the user's Git identity.
    #[serde(default)]
    pub mine: bool,
    /// Unix seconds when this summary was produced.
    #[serde(default)]
    pub scanned_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScriptEntry {
    pub name: String,
    pub command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ManifestInfo {
    pub kind: String,
    pub name: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub license: Option<String>,
    pub keywords: Vec<String>,
    pub dependencies: Vec<String>,
    pub scripts: Vec<ScriptEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CommitEntry {
    pub id: String,
    pub summary: String,
    pub author: String,
    pub timestamp: i64,
    pub mine: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    /// One of `modified`, `added`, `deleted`, `renamed`, `typechange`,
    /// `untracked`, or `conflicted`.
    pub kind: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RepoDetails {
    #[serde(flatten)]
    pub summary: RepoSummary,
    pub readme_markdown: Option<String>,
    pub manifest_info: Option<ManifestInfo>,
    pub file_count: u32,
    #[serde(default)]
    pub recent_commits: Vec<CommitEntry>,
    #[serde(default)]
    pub changes: Vec<FileChange>,
    #[serde(default)]
    pub branches: Vec<BranchInfo>,
    #[serde(default)]
    pub remotes: Vec<RemoteInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub extension: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub path: String,
    pub content: String,
    pub truncated: bool,
    pub is_binary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRepo {
    pub id: u64,
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub owner_avatar_url: Option<String>,
    pub description: Option<String>,
    pub html_url: String,
    pub clone_url: String,
    pub language: Option<String>,
    pub topics: Vec<String>,
    pub stargazers_count: u32,
    pub forks_count: u32,
    pub open_issues_count: u32,
    pub default_branch: String,
    pub homepage: Option<String>,
    pub archived: bool,
    pub fork: bool,
    pub private: bool,
    pub pushed_at: Option<String>,
    pub updated_at: Option<String>,
    pub license: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitHubUser {
    pub login: String,
    pub avatar_url: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedRepo {
    pub repo: GitHubRepo,
    pub fetched_at: i64,
    pub etag: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CachedStarred {
    pub repos: Vec<GitHubRepo>,
    pub fetched_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitHubCache {
    pub repos: std::collections::HashMap<String, CachedRepo>,
    pub starred: Option<CachedStarred>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub github_token: Option<String>,
    pub recent_roots: Vec<String>,
    #[serde(default)]
    pub active_roots: Vec<String>,
    pub last_root: Option<String>,
    pub grouping: String,
    pub sort: String,
    #[serde(default)]
    pub keep_synced: bool,
    #[serde(default = "default_sync_interval_hours")]
    pub sync_interval_hours: u32,
    /// Quietly fetch one repository at a time in the background, so ahead
    /// and behind counts stay current without pulling anything.
    #[serde(default)]
    pub keep_fetched: bool,
    #[serde(default)]
    pub last_auto_sync_at: Option<i64>,
    #[serde(default)]
    pub last_git_sync_at: Option<i64>,
    /// Application name (macOS) or command used to open repositories in an editor.
    #[serde(default)]
    pub editor: Option<String>,
    /// Terminal application name (macOS) or command.
    #[serde(default)]
    pub terminal: Option<String>,
    #[serde(default = "default_density")]
    pub density: String,
}

fn default_sync_interval_hours() -> u32 {
    24
}

fn default_density() -> String {
    "comfortable".to_string()
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            github_token: None,
            recent_roots: Vec::new(),
            active_roots: Vec::new(),
            last_root: None,
            grouping: "age".to_string(),
            sort: "activity".to_string(),
            keep_synced: false,
            sync_interval_hours: default_sync_interval_hours(),
            keep_fetched: false,
            last_auto_sync_at: None,
            last_git_sync_at: None,
            editor: None,
            terminal: None,
            density: default_density(),
        }
    }
}

/// Distinguishes "field absent" (`None`) from "field set to null" (`Some(None)`).
fn double_option<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

/// A partial settings update. Absent fields are left unchanged, so the
/// frontend never overwrites state it has not loaded yet (such as the
/// remembered folders a concurrent scan just recorded).
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    #[serde(default, deserialize_with = "double_option")]
    pub github_token: Option<Option<String>>,
    pub grouping: Option<String>,
    pub sort: Option<String>,
    pub keep_synced: Option<bool>,
    pub sync_interval_hours: Option<u32>,
    pub keep_fetched: Option<bool>,
    #[serde(default, deserialize_with = "double_option")]
    pub editor: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_option")]
    pub terminal: Option<Option<String>>,
    pub density: Option<String>,
}

impl SettingsPatch {
    pub fn apply(self, settings: &mut Settings) {
        if let Some(token) = self.github_token {
            settings.github_token = token
                .map(|token| token.trim().to_string())
                .filter(|token| !token.is_empty());
        }
        if let Some(grouping) = self.grouping {
            settings.grouping = grouping;
        }
        if let Some(sort) = self.sort {
            settings.sort = sort;
        }
        if let Some(keep_synced) = self.keep_synced {
            settings.keep_synced = keep_synced;
        }
        if let Some(hours) = self.sync_interval_hours {
            settings.sync_interval_hours = hours.clamp(1, 24 * 30);
        }
        if let Some(keep_fetched) = self.keep_fetched {
            settings.keep_fetched = keep_fetched;
        }
        if let Some(editor) = self.editor {
            settings.editor = editor.filter(|value| !value.trim().is_empty());
        }
        if let Some(terminal) = self.terminal {
            settings.terminal = terminal.filter(|value| !value.trim().is_empty());
        }
        if let Some(density) = self.density {
            settings.density = density;
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scan_id: u64,
    pub scanned: usize,
    pub found: usize,
    pub current: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubSyncProgress {
    pub done: usize,
    pub total: usize,
    pub current: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubSyncIssue {
    pub repo: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitHubSyncReport {
    pub repos: Vec<GitHubRepo>,
    pub issues: Vec<GitHubSyncIssue>,
    /// Set when a request failure (rate limit, authentication, network)
    /// stopped the sync early. Repositories fetched before then are kept.
    pub stopped: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncProgress {
    pub done: usize,
    pub total: usize,
    pub current: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncResult {
    pub path: String,
    pub name: String,
    /// `updated`, `upToDate`, `incoming` (fetch found new commits),
    /// `skipped`, or `failed`.
    pub state: String,
    pub message: String,
    pub from: Option<String>,
    pub to: Option<String>,
    /// Working tree and upstream state after the operation, when readable.
    pub status: Option<GitRepoStatus>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncReport {
    pub operation: String,
    pub results: Vec<GitSyncResult>,
    pub updated: usize,
    pub up_to_date: usize,
    pub incoming: usize,
    pub skipped: usize,
    pub failed: usize,
}

impl GitSyncReport {
    pub fn from_results(operation: &str, results: Vec<GitSyncResult>) -> Self {
        let mut report = Self {
            operation: operation.to_string(),
            results,
            ..Self::default()
        };
        for result in &report.results {
            match result.state.as_str() {
                "updated" => report.updated += 1,
                "upToDate" => report.up_to_date += 1,
                "incoming" => report.incoming += 1,
                "skipped" => report.skipped += 1,
                _ => report.failed += 1,
            }
        }
        report
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloneProgress {
    pub id: String,
    pub phase: String,
    pub fraction: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloneRepoResult {
    pub source: String,
    pub name: Option<String>,
    pub path: Option<String>,
    pub state: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppChoice {
    /// Value stored in settings and passed to the opener.
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApps {
    pub editors: Vec<AppChoice>,
    pub terminals: Vec<AppChoice>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadmeMatch {
    pub id: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoLocation {
    pub path: String,
    pub root: String,
}
