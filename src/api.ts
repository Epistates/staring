import { invoke } from "@tauri-apps/api/core";
import type {
  FileContent,
  FileEntry,
  CloneReport,
  GitHubRepo,
  GitHubSyncReport,
  GitHubUser,
  GitSyncReport,
  GitSyncResult,
  RepoDetails,
  RepoSummary,
  Settings,
} from "./types";

export const api = {
  scanDirectory: (root: string) => invoke<RepoSummary[]>("scan_directory", { root }),
  scanDirectories: (roots: string[]) => invoke<RepoSummary[]>("scan_directories", { roots }),
  getRepoDetails: (path: string, root: string) =>
    invoke<RepoDetails>("get_repo_details", { path, root }),
  searchReadmes: (entries: ReadmeSearchEntry[], query: string) =>
    invoke<string[]>("search_readmes", { entries, query }),
  listDirectory: (path: string) => invoke<FileEntry[]>("list_directory", { path }),
  readTextFile: (path: string, maxBytes?: number) =>
    invoke<FileContent>("read_text_file", { path, maxBytes }),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  setRepoTags: (path: string, tags: string[]) => invoke<void>("set_repo_tags", { path, tags }),
  getAllTags: () => invoke<string[]>("get_all_tags"),
  clearGithubCache: () => invoke<void>("clear_github_cache"),
  detectGithubToken: () => invoke<string | null>("detect_github_token"),
  openPath: (path: string) => invoke<void>("open_path", { path }),
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  openInEditor: (path: string) => invoke<void>("open_in_editor", { path }),
  githubValidateToken: (token: string) => invoke<GitHubUser>("github_validate_token", { token }),
  githubStarred: (refresh: boolean) => invoke<GitHubRepo[]>("github_starred", { refresh }),
  githubRepo: (owner: string, repo: string, refresh: boolean) =>
    invoke<GitHubRepo>("github_repo", { owner, repo, refresh }),
  githubReadme: (owner: string, repo: string, refresh: boolean) =>
    invoke<string>("github_readme", { owner, repo, refresh }),
  githubSyncLocal: (root: string) => invoke<GitHubSyncReport>("github_sync_local", { root }),
  pullRepository: (path: string) => invoke<GitSyncResult>("pull_repository", { path }),
  pullRepositories: (roots: string[], automatic: boolean) =>
    invoke<GitSyncReport>("pull_repositories", { roots, automatic }),
  cloneRepositories: (root: string, sources: string[]) =>
    invoke<CloneReport>("clone_repositories", { root, sources }),
};
export interface ReadmeSearchEntry {
  id: string;
  readmePath: string | null;
}

