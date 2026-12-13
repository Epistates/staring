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

export interface RepoDetails extends RepoSummary {
  readmeMarkdown: string | null;
  manifestInfo: ManifestInfo | null;
  fileCount: number;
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

export interface Settings {
  githubToken: string | null;
  recentRoots: string[];
  activeRoots: string[];
  lastRoot: string | null;
  grouping: string;
  sort: string;
  keepSynced: boolean;
  syncIntervalHours: number;
  lastAutoSyncAt: number | null;
  lastGitSyncAt: number | null;
}

export interface GitHubUser {
  login: string;
  avatarUrl: string | null;
  name: string | null;
}

export interface ScanProgress {
  scanned: number;
  found: number;
  current: string;
}

export interface GitHubSyncProgress {
  done: number;
  total: number;
  current: string;
}

export interface GitHubSyncIssue {
  repo: string;
  message: string;
}

export interface GitHubSyncReport {
  repos: RepoSummary[];
  issues: GitHubSyncIssue[];
}

export interface GitSyncProgress {
  done: number;
  total: number;
  current: string;
}

export type GitSyncState = "updated" | "upToDate" | "skipped" | "failed";

export interface GitSyncResult {
  path: string;
  name: string;
  state: GitSyncState;
  message: string;
  from: string | null;
  to: string | null;
}

export interface GitSyncReport {
  results: GitSyncResult[];
  updated: number;
  upToDate: number;
  skipped: number;
  failed: number;
}

export interface CloneProgress {
  done: number;
  total: number;
  current: string;
}

export type CloneState = "cloned" | "skipped" | "failed";

export interface CloneRepoResult {
  source: string;
  name: string | null;
  path: string | null;
  state: CloneState;
  message: string;
}

export interface CloneReport {
  results: CloneRepoResult[];
  cloned: number;
  skipped: number;
  failed: number;
}

export type ModeId = "library" | "stars";
export type Grouping = "none" | "language" | "folder" | "root" | "tag";
export type SortKey = "name" | "activity" | "stars" | "language";
export type StatusFilter = "all" | "attention" | "behind" | "dirty" | "ahead" | "no-upstream";
