import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  CloneRepoResult,
  FileContent,
  FileEntry,
  GitHubRepo,
  GitHubSyncReport,
  GitHubUser,
  GitSyncReport,
  GitSyncResult,
  InstalledApps,
  ReadmeMatch,
  RepoDetails,
  RepoLocation,
  RepoSummary,
  ScanResult,
  Settings,
  SettingsPatch,
} from "./types";

type Args = Record<string, unknown>;

function call<T>(command: string, args?: Args): Promise<T> {
  return invoke<T>(command, args);
}

/** Subscribes to a backend event. Returns an unsubscribe function. */
export function onEvent<T>(name: string, handler: (payload: T) => void): () => void {
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  void listen<T>(name, (event) => handler(event.payload)).then((stop) => {
    if (cancelled) stop();
    else unlisten = stop;
  });
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

export async function chooseDirectory(defaultPath?: string): Promise<string | null> {
  const selected = await open({ directory: true, multiple: false, defaultPath });
  return typeof selected === "string" ? selected : null;
}

export async function openExternal(url: string): Promise<void> {
  await openUrl(url);
}

/** A URL the webview can load for a local file (README images). */
export function localFileUrl(path: string): string {
  return convertFileSrc(path);
}

export const api = {
  getSettings: () => call<Settings>("get_settings"),
  updateSettings: (patch: SettingsPatch) => call<Settings>("update_settings", { patch }),
  setActiveRoots: (roots: string[]) => call<Settings>("set_active_roots", { roots }),
  forgetRoots: (roots: string[]) => call<Settings>("forget_roots", { roots }),
  cachedLibrary: (roots: string[]) => call<RepoSummary[]>("cached_library", { roots }),
  scanRoots: (roots: string[], scanId: number) =>
    call<ScanResult>("scan_roots", { roots, scanId }),
  refreshRepos: (repos: RepoLocation[]) => call<RepoSummary[]>("refresh_repos", { repos }),
  getRepoDetails: (path: string, root: string) =>
    call<RepoDetails>("get_repo_details", { path, root }),
  searchReadmes: (entries: { id: string; readmePath: string | null }[], query: string) =>
    call<ReadmeMatch[]>("search_readmes", { entries, query }),
  listDirectory: (path: string) => call<FileEntry[]>("list_directory", { path }),
  readTextFile: (path: string, maxBytes?: number) =>
    call<FileContent>("read_text_file", { path, maxBytes }),
  setRepoTags: (path: string, tags: string[]) => call<string[]>("set_repo_tags", { path, tags }),
  clearGithubCache: () => call<void>("clear_github_cache"),
  detectGithubToken: () => call<string | null>("detect_github_token"),
  detectApps: () => call<InstalledApps>("detect_apps"),
  openPath: (path: string) => call<void>("open_path", { path }),
  revealPath: (path: string) => call<void>("reveal_path", { path }),
  openInEditor: (path: string) => call<void>("open_in_editor", { path }),
  openInTerminal: (path: string) => call<void>("open_in_terminal", { path }),
  githubValidateToken: (token: string) => call<GitHubUser>("github_validate_token", { token }),
  githubStarred: (refresh: boolean) => call<GitHubRepo[]>("github_starred", { refresh }),
  githubRepo: (owner: string, repo: string, refresh: boolean) =>
    call<GitHubRepo>("github_repo", { owner, repo, refresh }),
  githubReadme: (owner: string, repo: string, refresh: boolean) =>
    call<string>("github_readme", { owner, repo, refresh }),
  githubSync: (fullNames: string[]) => call<GitHubSyncReport>("github_sync", { fullNames }),
  pullRepository: (path: string) => call<GitSyncResult>("pull_repository", { path }),
  pullRepositories: (paths: string[], automatic: boolean) =>
    call<GitSyncReport>("pull_repositories", { paths, automatic }),
  fetchRepositories: (paths: string[]) => call<GitSyncReport>("fetch_repositories", { paths }),
  cloneRepository: (id: string, root: string, source: string) =>
    call<CloneRepoResult>("clone_repository", { id, root, source }),
};
