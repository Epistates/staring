use serde::{Deserialize, Serialize};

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

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub dirty: bool,
    pub conflicted: bool,
    pub detached: bool,
    pub has_upstream: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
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
pub struct RepoDetails {
    #[serde(flatten)]
    pub summary: RepoSummary,
    pub readme_markdown: Option<String>,
    pub manifest_info: Option<ManifestInfo>,
    pub file_count: u32,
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
    #[serde(default)]
    pub last_auto_sync_at: Option<i64>,
    #[serde(default)]
    pub last_git_sync_at: Option<i64>,
}

fn default_sync_interval_hours() -> u32 {
    24
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            github_token: None,
            recent_roots: Vec::new(),
            active_roots: Vec::new(),
            last_root: None,
            grouping: "language".to_string(),
            sort: "name".to_string(),
            keep_synced: false,
            sync_interval_hours: default_sync_interval_hours(),
            last_auto_sync_at: None,
            last_git_sync_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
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
    pub repos: Vec<RepoSummary>,
    pub issues: Vec<GitHubSyncIssue>,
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
    pub state: String,
    pub message: String,
    pub from: Option<String>,
    pub to: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncReport {
    pub results: Vec<GitSyncResult>,
    pub updated: usize,
    pub up_to_date: usize,
    pub skipped: usize,
    pub failed: usize,
}

impl GitSyncReport {
    pub fn from_results(results: Vec<GitSyncResult>) -> Self {
        let mut report = Self {
            results,
            ..Self::default()
        };
        for result in &report.results {
            match result.state.as_str() {
                "updated" => report.updated += 1,
                "upToDate" => report.up_to_date += 1,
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
    pub done: usize,
    pub total: usize,
    pub current: String,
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

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CloneReport {
    pub results: Vec<CloneRepoResult>,
    pub cloned: usize,
    pub skipped: usize,
    pub failed: usize,
}
