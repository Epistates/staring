export interface LanguageStat {
  name: string;
  color: string;
  bytes: number;
  percent: number;
}

export interface GitRemote {
  url: string;
  host: string;
  owner: string | null;
  repo: string | null;
}

export interface CommitInfo {
  message: string;
  author: string;
  timestamp: number;
}

export interface GitRepoStatus {
  dirty: boolean;
  conflicted: boolean;
  detached: boolean;
  hasUpstream: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Tracked files with staged or unstaged changes. */
  changes: number;
  /** Untracked files and folders. */
  untracked: number;
  stashes: number;
  /** When the repository last fetched from its remote; ahead and behind are only as fresh as this. */
  lastFetchedAt?: number | null;
}

export interface GitHubRepo {
  id: number;
  fullName: string;
  name: string;
  owner: string;
  ownerAvatarUrl: string | null;
  description: string | null;
  htmlUrl: string;
  cloneUrl: string;
  language: string | null;
  topics: string[];
  stargazersCount: number;
  forksCount: number;
  openIssuesCount: number;
  defaultBranch: string;
  homepage: string | null;
  archived: boolean;
  fork: boolean;
  private: boolean;
  pushedAt: string | null;
  updatedAt: string | null;
  license: string | null;
}

export interface RepoSummary {
  id: string;
  name: string;
  path: string;
  relativePath: string;
  description: string | null;
  summary: string | null;
  readmePath: string | null;
  languages: LanguageStat[];
  primaryLanguage: string | null;
  frameworks: string[];
  keywords: string[];
  tags: string[];
  manifest: string | null;
  remote: GitRemote | null;
  branch: string | null;
  gitStatus: GitRepoStatus;
  lastCommit: CommitInfo | null;
  lastModified: number;
  stars: number | null;
  isStarred: boolean;
  github: GitHubRepo | null;
  /** Commits per week, oldest first; the last entry is the week starting at `activityWeek`. */
  activity: number[];
  /** Unix seconds of the Monday (UTC) that starts the last activity bucket. */
  activityWeek: number;
  /** Oldest commit counted when history was too long to count in full. */
  activityCutoff?: number;
  /** Recent history includes commits by the user's Git identity. */
  mine: boolean;
  scannedAt: number;
}

export interface ScriptEntry {
  name: string;
  command: string;
}

export interface ManifestInfo {
  kind: string;
  name: string | null;
  version: string | null;
  description: string | null;
  license: string | null;
  keywords: string[];
  dependencies: string[];
  scripts: ScriptEntry[];
}

export interface CommitEntry {
  id: string;
  summary: string;
  author: string;
  timestamp: number;
  mine: boolean;
}

export type FileChangeKind =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "typechange"
  | "untracked"
  | "conflicted";

export interface FileChange {
  path: string;
  kind: FileChangeKind;
  staged: boolean;
}

export interface BranchInfo {
  name: string;
  current: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  timestamp: number;
}

export interface RemoteInfo {
  name: string;
  url: string;
}

export interface RepoDetails extends RepoSummary {
  readmeMarkdown: string | null;
  manifestInfo: ManifestInfo | null;
  fileCount: number;
  recentCommits: CommitEntry[];
  changes: FileChange[];
  branches: BranchInfo[];
  remotes: RemoteInfo[];
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  extension: string | null;
}

export interface FileContent {
  path: string;
  content: string;
  truncated: boolean;
  isBinary: boolean;
}

export type Density = "comfortable" | "compact";

export interface Settings {
  githubToken: string | null;
  recentRoots: string[];
  activeRoots: string[];
  lastRoot: string | null;
  grouping: string;
  sort: string;
  keepSynced: boolean;
  syncIntervalHours: number;
  keepFetched: boolean;
  lastAutoSyncAt: number | null;
  lastGitSyncAt: number | null;
  editor: string | null;
  terminal: string | null;
  density: string;
}

export type SettingsPatch = Partial<
  Pick<
    Settings,
    | "githubToken"
    | "grouping"
    | "sort"
    | "keepSynced"
    | "syncIntervalHours"
    | "keepFetched"
    | "editor"
    | "terminal"
    | "density"
  >
>;

export interface GitHubUser {
  login: string;
  avatarUrl: string | null;
  name: string | null;
}

export interface ScanResult {
  repos: RepoSummary[];
  missing: string[];
}

export interface ScanProgress {
  scanId: number;
  scanned: number;
  found: number;
  current: string;
}

export interface ProgressEvent {
  done: number;
  total: number;
  current: string;
}

export interface GitHubSyncIssue {
  repo: string;
  message: string;
}

export interface GitHubSyncReport {
  repos: GitHubRepo[];
  issues: GitHubSyncIssue[];
  stopped: string | null;
}

export type GitSyncState = "updated" | "upToDate" | "incoming" | "skipped" | "failed";

export interface GitSyncResult {
  path: string;
  name: string;
  state: GitSyncState;
  message: string;
  from: string | null;
  to: string | null;
  status: GitRepoStatus | null;
}

export interface GitSyncReport {
  operation: "pull" | "fetch";
  results: GitSyncResult[];
  updated: number;
  upToDate: number;
  incoming: number;
  skipped: number;
  failed: number;
}

export type CloneState = "cloned" | "skipped" | "failed";

export interface CloneRepoResult {
  source: string;
  name: string | null;
  path: string | null;
  state: CloneState;
  message: string;
}

export interface AppChoice {
  id: string;
  label: string;
}

export interface InstalledApps {
  editors: AppChoice[];
  terminals: AppChoice[];
}

export interface ReadmeMatch {
  id: string;
  snippet: string;
}

export interface RepoLocation {
  path: string;
  root: string;
}

export type Grouping = "none" | "age" | "language" | "root" | "folder" | "owner" | "tag";
export type SortKey = "name" | "activity" | "busy" | "stars" | "language";
