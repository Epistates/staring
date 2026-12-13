import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowDownToLine, CircleAlert, Github, RefreshCw } from "lucide-react";
import { api } from "./api";
import { CloneDialog } from "./components/CloneDialog";
import { FilePreview } from "./components/FilePreview";
import { RepoDetail, StarDetail } from "./components/RepoDetail";
import { RepoList, StarList, type RepoGroup, type StarGroup } from "./components/RepoList";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { SyncReportDialog } from "./components/SyncReportDialog";
import { Spinner } from "./components/ui";
import { rankItems, localSearchFields, type SearchField } from "./search";
import type {
  GitHubRepo,
  GitHubSyncIssue,
  GitHubSyncProgress,
  GitSyncProgress,
  GitSyncReport,
  GitSyncResult,
  Grouping,
  ModeId,
  RepoDetails,
  RepoSummary,
  ScanProgress,
  Settings,
  SortKey,
  StatusFilter,
} from "./types";

const DEFAULT_SETTINGS: Settings = {
  githubToken: null,
  recentRoots: [],
  activeRoots: [],
  lastRoot: null,
  grouping: "language",
  sort: "name",
  keepSynced: false,
  syncIntervalHours: 24,
  lastAutoSyncAt: null,
  lastGitSyncAt: null,
};

interface Toast {
  id: number;
  message: string;
  kind: "info" | "error";
}

function repoFullName(repo: RepoSummary): string | null {
  if (repo.github?.fullName) return repo.github.fullName;
  if (
    repo.remote?.owner &&
    repo.remote.repo &&
    repo.remote.host.toLowerCase() === "github.com"
  ) {
    return `${repo.remote.owner}/${repo.remote.repo}`;
  }
  return null;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function isWithinRoot(path: string, root: string): boolean {
  const normalizedPath = path.replace(/\\/g, "/").replace(/\/+$/, "");
  const normalizedRoot = root.replace(/\\/g, "/").replace(/\/+$/, "");
  return (
    normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`)
  );
}

function rootForPath(path: string, roots: string[]): string | null {
  const matches = roots.filter((root) => isWithinRoot(path, root));
  matches.sort((left, right) => right.length - left.length);
  return matches[0] ?? null;
}

function rootForRepo(repo: RepoSummary, roots: string[]): string | null {
  return rootForPath(repo.path, roots);
}

function repoSummaryFromDetails(details: RepoDetails): RepoSummary {
  const {
    readmeMarkdown: _readmeMarkdown,
    manifestInfo: _manifestInfo,
    fileCount: _fileCount,
    ...summary
  } = details;
  return summary;
}

function starSearchFields(repo: GitHubRepo): SearchField[] {
  return [
    { text: repo.name, weight: 6 },
    { text: repo.fullName, weight: 5 },
    { text: repo.description ?? "", weight: 2 },
    { text: repo.topics.join(" "), weight: 4 },
    { text: repo.language ?? "", weight: 2 },
    { text: repo.owner, weight: 2 },
  ];
}

function sortRepos(repos: RepoSummary[], sort: SortKey): RepoSummary[] {
  const sorted = [...repos];
  sorted.sort((left, right) => {
    switch (sort) {
      case "activity":
        return right.lastModified - left.lastModified;
      case "stars":
        return (right.stars ?? -1) - (left.stars ?? -1) || left.name.localeCompare(right.name);
      case "language":
        return (
          (left.primaryLanguage ?? "zzz").localeCompare(right.primaryLanguage ?? "zzz") ||
          left.name.localeCompare(right.name)
        );
      default:
        return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
    }
  });
  return sorted;
}

function groupRepos(
  repos: RepoSummary[],
  grouping: Grouping,
  roots: string[],
): RepoGroup[] {
  if (grouping === "none") return [{ key: "all", label: "", repos }];
  const groups = new Map<string, { label: string; repos: RepoSummary[] }>();
  const add = (key: string, label: string, repo: RepoSummary) => {
    const existing = groups.get(key);
    if (existing) existing.repos.push(repo);
    else groups.set(key, { label, repos: [repo] });
  };
  for (const repo of repos) {
    if (grouping === "language") {
      const key = repo.primaryLanguage ?? "Other";
      add(`language:${key}`, key, repo);
    } else if (grouping === "root") {
      const root = rootForRepo(repo, roots);
      add(`root:${root ?? "other"}`, root ? baseName(root) : "Other", repo);
    } else if (grouping === "folder") {
      const parts = repo.relativePath.split(/[\\/]/);
      const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "Root";
      const root = roots.length > 1 ? rootForRepo(repo, roots) : null;
      add(
        `folder:${root ?? ""}:${folder}`,
        root ? `${baseName(root)} / ${folder}` : folder,
        repo,
      );
    } else if (repo.tags.length === 0) {
      add("tag:Untagged", "Untagged", repo);
    } else {
      for (const tag of repo.tags) {
        add(`tag:${tag}`, tag, repo);
      }
    }
  }
  return Array.from(groups.entries())
    .sort(([, left], [, right]) => {
      if (left.label === "Other" || left.label === "Untagged") return 1;
      if (right.label === "Other" || right.label === "Untagged") return -1;
      return left.label.localeCompare(right.label);
    })
    .map(([key, group]) => ({ key, label: group.label, repos: group.repos }));
}

function reportFromResults(results: GitSyncResult[]): GitSyncReport {
  return {
    results,
    updated: results.filter((result) => result.state === "updated").length,
    upToDate: results.filter((result) => result.state === "upToDate").length,
    skipped: results.filter((result) => result.state === "skipped").length,
    failed: results.filter((result) => result.state === "failed").length,
  };
}

function App() {
  const [mode, setMode] = useState<ModeId>("library");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [activeRoots, setActiveRoots] = useState<string[]>([]);
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState("");
  const [search, setSearch] = useState("");
  const [languageFilter, setLanguageFilter] = useState<string[]>([]);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [grouping, setGroupingState] = useState<Grouping>("language");
  const [sort, setSortState] = useState<SortKey>("name");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState<RepoDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsVersion, setDetailsVersion] = useState(0);
  const [starred, setStarred] = useState<GitHubRepo[]>([]);
  const [starsLoaded, setStarsLoaded] = useState(false);
  const [starsLoading, setStarsLoading] = useState(false);
  const [starsError, setStarsError] = useState<string | null>(null);
  const [selectedStarName, setSelectedStarName] = useState<string | null>(null);
  const [starReadme, setStarReadme] = useState<string | null>(null);
  const [starReadmeLoading, setStarReadmeLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState("");
  const [pulling, setPulling] = useState(false);
  const [pullingPath, setPullingPath] = useState<string | null>(null);
  const [pullStatus, setPullStatus] = useState("");
  const [syncReport, setSyncReport] = useState<GitSyncReport | null>(null);
  const [syncReportOpen, setSyncReportOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const scanRequest = useRef(0);
  const gitOperationRunning = useRef(false);
  const selectedIdRef = useRef<string | null>(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const notify = useCallback((message: string, kind: "info" | "error" = "info") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 4500);
  }, []);

  const scanRoots = useCallback(
    async (
      roots: string[],
      options: { quiet?: boolean; preserveFilters?: boolean } = {},
    ) => {
      const request = ++scanRequest.current;
      setScanning(true);
      setActiveRoots(roots);
      setScanStatus(
        roots.length > 1 ? `Scanning ${roots.length} folders…` : "Discovering repositories…",
      );
      try {
        const result = await api.scanDirectories(roots);
        if (request !== scanRequest.current) return;
        setRepos(result);
        setDetailsVersion((version) => version + 1);
        setSelectedId((current) =>
          result.some((repo) => repo.id === current) ? current : result[0]?.id ?? null,
        );
        if (!options.preserveFilters) {
          setLanguageFilter([]);
          setTagFilter([]);
        }
        if (!options.quiet && roots.length > 0) {
          notify(
            roots.length > 1
              ? `Found ${result.length} repositories across ${roots.length} folders.`
              : `Found ${result.length} repositories.`,
          );
        }
        const stored = await api.getSettings();
        if (request !== scanRequest.current) return;
        setSettings(stored);
        setActiveRoots(Array.isArray(stored.activeRoots) ? stored.activeRoots : []);
      } catch (reason) {
        if (request === scanRequest.current) notify(String(reason), "error");
      } finally {
        if (request === scanRequest.current) {
          setScanning(false);
          setScanStatus("");
        }
      }
    },
    [notify],
  );

  const refreshRepository = useCallback(
    async (path: string, roots: string[]): Promise<RepoSummary | null> => {
      const root = rootForPath(path, roots);
      if (!root) return null;
      const refreshed = await api.getRepoDetails(path, root);
      const summary = repoSummaryFromDetails(refreshed);
      setRepos((current) =>
        current.map((repo) => (repo.id === path ? summary : repo)),
      );
      if (selectedIdRef.current === path) setDetails(refreshed);
      return summary;
    },
    [],
  );

  useEffect(() => {
    let active = true;
    api
      .getSettings()
      .then((stored) => {
        if (!active) return;
        setSettings(stored);
        if (["none", "language", "folder", "root", "tag"].includes(stored.grouping)) {
          setGroupingState(stored.grouping as Grouping);
        }
        if (["name", "activity", "stars", "language"].includes(stored.sort)) {
          setSortState(stored.sort as SortKey);
        }
        const savedRoots = Array.isArray(stored.activeRoots) ? stored.activeRoots : [];
        const initialRoots =
          savedRoots.length > 0 ? savedRoots : stored.lastRoot ? [stored.lastRoot] : [];
        if (initialRoots.length > 0) {
          setActiveRoots(initialRoots);
          void scanRoots(initialRoots);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [scanRoots]);

  useEffect(() => {
    const unlistenScan = listen<ScanProgress>("scan-progress", (event) => {
      const { scanned, found, current } = event.payload;
      const name = current.split("/").pop() || current;
      setScanStatus(found ? `Scanning ${scanned + 1}/${found} · ${name}` : "Scanning…");
    });
    const unlistenSync = listen<GitHubSyncProgress>("github-sync-progress", (event) => {
      const { done, total, current } = event.payload;
      setSyncStatus(`Syncing ${done}/${total} · ${current}`);
    });
    const unlistenGit = listen<GitSyncProgress>("git-sync-progress", (event) => {
      const { done, total, current } = event.payload;
      setPullStatus(`Pulling ${Math.min(done + 1, total)}/${total} · ${current}`);
    });
    return () => {
      unlistenScan.then((unlisten) => unlisten());
      unlistenSync.then((unlisten) => unlisten());
      unlistenGit.then((unlisten) => unlisten());
    };
  }, []);

  const loadStars = useCallback(
    async (refresh: boolean) => {
      setStarsLoading(true);
      setStarsError(null);
      try {
        const result = await api.githubStarred(refresh);
        setStarred(result);
        setStarsLoaded(true);
        setSelectedStarName((current) =>
          result.some((repo) => repo.fullName === current)
            ? current
            : result[0]?.fullName ?? null,
        );
        if (refresh) notify(`Loaded ${result.length} starred repositories.`);
      } catch (reason) {
        setStarsError(String(reason));
      } finally {
        setStarsLoading(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    if (mode === "stars" && settings.githubToken && !starsLoaded && !starsLoading) {
      void loadStars(false);
    }
  }, [mode, settings.githubToken, starsLoaded, starsLoading, loadStars]);

  const selectedRepo = useMemo(
    () => repos.find((repo) => repo.id === selectedId) ?? null,
    [repos, selectedId],
  );

  const detailsRoot = useMemo(() => {
    if (!selectedRepo) return null;
    return rootForRepo(selectedRepo, activeRoots);
  }, [selectedRepo, activeRoots]);

  useEffect(() => {
    if (mode !== "library" || !selectedId || !detailsRoot) {
      setDetails(null);
      setDetailsLoading(false);
      return;
    }
    let cancelled = false;
    setDetailsLoading(true);
    api
      .getRepoDetails(selectedId, detailsRoot)
      .then((result) => {
        if (!cancelled) setDetails(result);
      })
      .catch((reason) => {
        if (!cancelled) notify(String(reason), "error");
      })
      .finally(() => {
        if (!cancelled) setDetailsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, detailsRoot, mode, notify, detailsVersion]);

  const selectedStar = useMemo(
    () => starred.find((repo) => repo.fullName === selectedStarName) ?? null,
    [starred, selectedStarName],
  );

  useEffect(() => {
    if (!selectedStar) {
      setStarReadme(null);
      return;
    }
    let cancelled = false;
    setStarReadmeLoading(true);
    setStarReadme(null);
    api
      .githubReadme(selectedStar.owner, selectedStar.name, false)
      .then((readme) => {
        if (!cancelled) setStarReadme(readme);
      })
      .catch(() => {
        if (!cancelled) setStarReadme(null);
      })
      .finally(() => {
        if (!cancelled) setStarReadmeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedStar]);

  const languages = useMemo(() => {
    const map = new Map<string, { name: string; color: string; count: number }>();
    for (const repo of repos) {
      if (!repo.primaryLanguage) continue;
      const existing = map.get(repo.primaryLanguage);
      if (existing) existing.count += 1;
      else
        map.set(repo.primaryLanguage, {
          name: repo.primaryLanguage,
          color: repo.languages[0]?.color ?? "#8b949e",
          count: 1,
        });
    }
    return Array.from(map.values()).sort(
      (left, right) => right.count - left.count || left.name.localeCompare(right.name),
    );
  }, [repos]);

  const availableTags = useMemo(() => {
    const tags = new Set<string>();
    for (const repo of repos) {
      for (const tag of repo.tags) tags.add(tag);
    }
    return Array.from(tags).sort();
  }, [repos]);

  const rootLabels = useMemo(() => {
    const labels = new Map<string, string>();
    for (const repo of repos) {
      const root = rootForRepo(repo, activeRoots);
      if (root) labels.set(repo.id, baseName(root));
    }
    return labels;
  }, [repos, activeRoots]);

  const rootCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const root of activeRoots) counts[root] = 0;
    for (const repo of repos) {
      const root = rootForRepo(repo, activeRoots);
      if (root) counts[root] = (counts[root] ?? 0) + 1;
    }
    return counts;
  }, [repos, activeRoots]);

  const filteredRepos = useMemo(() => {
    const filtered = repos.filter((repo) => {
      if (languageFilter.length > 0 && !languageFilter.includes(repo.primaryLanguage ?? "")) {
        return false;
      }
      if (tagFilter.length > 0 && !tagFilter.some((tag) => repo.tags.includes(tag))) {
        return false;
      }
      const status = repo.gitStatus;
      if (statusFilter === "behind" && status.behind === 0) return false;
      if (statusFilter === "ahead" && status.ahead === 0) return false;
      if (statusFilter === "dirty" && !status.dirty && !status.conflicted) return false;
      if (statusFilter === "no-upstream" && status.hasUpstream) return false;
      if (
        statusFilter === "attention" &&
        !status.dirty &&
        !status.conflicted &&
        !status.detached &&
        status.behind === 0 &&
        status.hasUpstream
      ) {
        return false;
      }
      return true;
    });
    if (search.trim()) return rankItems(filtered, search, localSearchFields);
    return sortRepos(filtered, sort);
  }, [repos, languageFilter, tagFilter, statusFilter, search, sort]);

  const groups = useMemo(
    () => groupRepos(filteredRepos, grouping, activeRoots),
    [filteredRepos, grouping, activeRoots],
  );

  useEffect(() => {
    setLanguageFilter((current) =>
      current.filter((name) => languages.some((language) => language.name === name)),
    );
  }, [languages]);

  useEffect(() => {
    setTagFilter((current) => current.filter((tag) => availableTags.includes(tag)));
  }, [availableTags]);

  const filteredStars = useMemo(() => {
    if (search.trim()) return rankItems(starred, search, starSearchFields);
    return starred;
  }, [starred, search]);

  const starGroups: StarGroup[] = useMemo(
    () => [{ key: "all", label: "", repos: filteredStars }],
    [filteredStars],
  );

  const localStarMatch = useMemo(() => {
    if (!selectedStar) return null;
    const fullName = selectedStar.fullName.toLowerCase();
    return repos.find((repo) => repoFullName(repo)?.toLowerCase() === fullName) ?? null;
  }, [repos, selectedStar]);

  const handleOpenDirectory = useCallback(async () => {
    if (scanning) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: activeRoots[0] ?? undefined,
      });
      if (typeof selected !== "string") return;
      if (activeRoots.includes(selected)) {
        notify("Folder is already active.");
        return;
      }
      setMode("library");
      void scanRoots([...activeRoots, selected]);
    } catch (reason) {
      notify(String(reason), "error");
    }
  }, [activeRoots, notify, scanRoots, scanning]);

  const handleCloned = useCallback(
    async (root: string) => {
      setMode("library");
      const nextRoots = activeRoots.includes(root) ? activeRoots : [...activeRoots, root];
      await scanRoots(nextRoots, { quiet: true, preserveFilters: true });
    },
    [activeRoots, scanRoots],
  );

  async function persistSettings(next: Settings) {
    setSettings(next);
    try {
      await api.saveSettings(next);
    } catch (reason) {
      notify(String(reason), "error");
    }
  }

  function handleToggleRoot(root: string) {
    const next = activeRoots.includes(root)
      ? activeRoots.filter((item) => item !== root)
      : [...activeRoots, root];
    void scanRoots(next);
  }

  function handleOnlyRoot(root: string) {
    if (activeRoots.length === 1 && activeRoots[0] === root) return;
    void scanRoots([root]);
  }

  function handleSelectAllRoots() {
    if (settings.recentRoots.length === 0) return;
    void scanRoots(settings.recentRoots);
  }

  async function handleRemoveRoot(root: string) {
    const wasActive = activeRoots.includes(root);
    const nextActive = activeRoots.filter((item) => item !== root);
    const next: Settings = {
      ...settings,
      recentRoots: settings.recentRoots.filter((item) => item !== root),
      activeRoots: nextActive,
      lastRoot: nextActive[0] ?? null,
    };
    await persistSettings(next);
    if (wasActive) void scanRoots(nextActive);
  }

  async function handleClearRoots() {
    scanRequest.current += 1;
    setScanning(false);
    setScanStatus("");
    setActiveRoots([]);
    setRepos([]);
    setSelectedId(null);
    setDetails(null);
    await persistSettings({
      ...settings,
      recentRoots: [],
      activeRoots: [],
      lastRoot: null,
    });
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void handleOpenDirectory();
        return;
      }
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === "Escape" && document.activeElement === searchRef.current) {
        setSearch("");
        searchRef.current?.blur();
        return;
      }
      if (typing || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      if (mode === "library") {
        if (filteredRepos.length === 0) return;
        const index = filteredRepos.findIndex((repo) => repo.id === selectedId);
        const next = Math.max(0, Math.min(filteredRepos.length - 1, index + direction));
        setSelectedId(filteredRepos[next].id);
      } else {
        if (filteredStars.length === 0) return;
        const index = filteredStars.findIndex((repo) => repo.fullName === selectedStarName);
        const next = Math.max(0, Math.min(filteredStars.length - 1, index + direction));
        setSelectedStarName(filteredStars[next].fullName);
      }
      window.setTimeout(() => {
        document.querySelector(".repo-card.selected")?.scrollIntoView({ block: "nearest" });
      }, 0);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    mode,
    filteredRepos,
    filteredStars,
    selectedId,
    selectedStarName,
    handleOpenDirectory,
  ]);

  async function handleSync() {
    if (activeRoots.length === 0) return;
    setSyncing(true);
    setSyncStatus("Starting GitHub sync…");
    try {
      const merged = new Map<string, RepoSummary>();
      const issues: GitHubSyncIssue[] = [];
      for (const root of activeRoots) {
        const result = await api.githubSyncLocal(root);
        for (const repo of result.repos) merged.set(repo.id, repo);
        issues.push(...result.issues);
      }
      setRepos(Array.from(merged.values()));
      setDetailsVersion((version) => version + 1);
      if (issues.length > 0) {
        notify(
          `GitHub metadata synced with ${issues.length} ${issues.length === 1 ? "issue" : "issues"}. ${issues[0].repo}: ${issues[0].message}`,
          "error",
        );
      } else {
        notify("GitHub metadata synced.");
      }
    } catch (reason) {
      notify(String(reason), "error");
    } finally {
      setSyncing(false);
      setSyncStatus("");
    }
  }

  const runGitSync = useCallback(
    async (roots: string[], automatic: boolean) => {
      if (roots.length === 0 || gitOperationRunning.current) return;
      gitOperationRunning.current = true;
      setPulling(true);
      setPullStatus("Checking repositories…");
      try {
        const report = await api.pullRepositories(roots, automatic);
        setSyncReport(report);
        setSettings(await api.getSettings());
        if (report.updated > 0) {
          setPullStatus("Refreshing updated repositories…");
          let refreshedAll = true;
          for (const result of report.results) {
            if (result.state !== "updated") continue;
            try {
              const refreshed = await refreshRepository(result.path, roots);
              if (!refreshed) {
                refreshedAll = false;
                break;
              }
            } catch {
              refreshedAll = false;
              break;
            }
          }
          if (!refreshedAll) {
            await scanRoots(roots, { quiet: true, preserveFilters: true });
          }
        } else {
          setDetailsVersion((version) => version + 1);
        }
        const issues = report.skipped + report.failed;
        if (!automatic || report.updated > 0 || issues > 0) {
          const summary = `Git sync: ${report.updated} updated, ${report.upToDate} up to date${
            issues > 0 ? `, ${report.skipped} skipped, ${report.failed} failed` : ""
          }.`;
          notify(summary, issues > 0 ? "error" : "info");
        }
      } catch (reason) {
        notify(`Git sync failed: ${String(reason)}`, "error");
      } finally {
        gitOperationRunning.current = false;
        setPulling(false);
        setPullStatus("");
      }
    },
    [notify, refreshRepository, scanRoots],
  );

  async function handlePullRepository(path: string) {
    if (gitOperationRunning.current) {
      notify("Another Git operation is already running.", "error");
      return;
    }
    gitOperationRunning.current = true;
    setPulling(true);
    setPullingPath(path);
    setPullStatus(`Pulling ${baseName(path)}…`);
    try {
      const result = await api.pullRepository(path);
      setSyncReport(reportFromResults([result]));
      setSettings(await api.getSettings());
      if (result.state === "updated") {
        setPullStatus(`Refreshing ${baseName(path)}…`);
        try {
          const refreshed = await refreshRepository(path, activeRoots);
          if (!refreshed) {
            await scanRoots(activeRoots, { quiet: true, preserveFilters: true });
          }
        } catch (reason) {
          notify(`Pulled, but could not refresh ${baseName(path)}: ${String(reason)}`, "error");
        }
      } else {
        setDetailsVersion((version) => version + 1);
      }
      notify(
        result.message,
        result.state === "updated" || result.state === "upToDate" ? "info" : "error",
      );
    } catch (reason) {
      notify(`Git pull failed: ${String(reason)}`, "error");
    } finally {
      gitOperationRunning.current = false;
      setPulling(false);
      setPullingPath(null);
      setPullStatus("");
    }
  }

  useEffect(() => {
    if (!settings.keepSynced || activeRoots.length === 0) return;
    let stopped = false;
    const check = () => {
      if (stopped || scanning || gitOperationRunning.current) return;
      const interval = Math.max(1, settings.syncIntervalHours || 24) * 60 * 60;
      const elapsed = Date.now() / 1000 - (settings.lastAutoSyncAt ?? 0);
      if (elapsed >= interval) void runGitSync(activeRoots, true);
    };
    check();
    const timer = window.setInterval(check, 15 * 60 * 1000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [
    activeRoots,
    runGitSync,
    scanning,
    settings.keepSynced,
    settings.syncIntervalHours,
    settings.lastAutoSyncAt,
  ]);

  async function handleTagsChanged(path: string, tags: string[]) {
    try {
      await api.setRepoTags(path, tags);
      setRepos((current) =>
        current.map((repo) => (repo.id === path ? { ...repo, tags } : repo)),
      );
      setDetails((current) => (current && current.id === path ? { ...current, tags } : current));
    } catch (reason) {
      notify(String(reason), "error");
    }
  }

  function updateGrouping(value: Grouping) {
    setGroupingState(value);
    const next = { ...settings, grouping: value };
    setSettings(next);
    api.saveSettings(next).catch(() => undefined);
  }

  function updateSort(value: SortKey) {
    setSortState(value);
    const next = { ...settings, sort: value };
    setSettings(next);
    api.saveSettings(next).catch(() => undefined);
  }

  function handleOpenUrl(url: string) {
    openUrl(url).catch((reason) => notify(String(reason), "error"));
  }

  function handleOpenPath(path: string) {
    api.openPath(path).catch((reason) => notify(String(reason), "error"));
  }

  function handleRevealPath(path: string) {
    api.revealPath(path).catch((reason) => notify(String(reason), "error"));
  }

  function handleOpenEditor(path: string) {
    api.openInEditor(path).catch((reason) => notify(String(reason), "error"));
  }

  async function refreshSelectedStar() {
    if (!selectedStar) return;
    try {
      const [repo, readme] = await Promise.all([
        api.githubRepo(selectedStar.owner, selectedStar.name, true),
        api.githubReadme(selectedStar.owner, selectedStar.name, true),
      ]);
      setStarred((current) =>
        current.map((item) => (item.fullName === repo.fullName ? repo : item)),
      );
      setStarReadme(readme);
      notify("Repository refreshed.");
    } catch (reason) {
      notify(String(reason), "error");
    }
  }

  const rootName =
    activeRoots.length === 0
      ? "Library"
      : activeRoots.length === 1
        ? baseName(activeRoots[0])
        : `${activeRoots.length} folders`;

  return (
    <div className="app-shell">
      <Sidebar
        mode={mode}
        setMode={setMode}
        settings={settings}
        activeRoots={activeRoots}
        rootCounts={rootCounts}
        scanning={scanning}
        scanStatus={scanStatus}
        onOpenDirectory={handleOpenDirectory}
        onToggleRoot={handleToggleRoot}
        onOnlyRoot={handleOnlyRoot}
        onRemoveRoot={(root) => void handleRemoveRoot(root)}
        onClearRoots={() => void handleClearRoots()}
        onSelectAllRoots={handleSelectAllRoots}
        onRescan={() => activeRoots.length > 0 && void scanRoots(activeRoots)}
        onClone={() => setCloneOpen(true)}
        search={search}
        setSearch={setSearch}
        searchRef={searchRef}
        grouping={grouping}
        setGrouping={updateGrouping}
        sort={sort}
        setSort={updateSort}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        languages={languages}
        languageFilter={languageFilter}
        toggleLanguage={(language) =>
          setLanguageFilter((current) =>
            current.includes(language)
              ? current.filter((item) => item !== language)
              : [...current, language],
          )
        }
        tags={availableTags}
        tagFilter={tagFilter}
        toggleTag={(tag) =>
          setTagFilter((current) =>
            current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag],
          )
        }
        repoCount={repos.length}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <section className="list-pane">
        <header className="list-header">
          <div>
            <h2>{mode === "library" ? rootName : "Starred repositories"}</h2>
            <span>
              {mode === "library"
                ? `${filteredRepos.length} of ${repos.length}`
                : `${filteredStars.length} repositories`}
            </span>
          </div>
          <div className="list-header-actions">
            {mode === "library" ? (
              <>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void runGitSync(activeRoots, false)}
                  disabled={activeRoots.length === 0 || pulling || scanning}
                  title="Fast-forward all clean repositories in the active folders"
                >
                  {pulling ? <Spinner size={13} /> : <ArrowDownToLine size={14} />}
                  {pulling ? "Pulling" : "Pull all"}
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void scanRoots(activeRoots)}
                  disabled={activeRoots.length === 0 || scanning}
                  title="Rescan"
                >
                  <RefreshCw size={15} className={scanning ? "spin" : ""} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={handleSync}
                  disabled={activeRoots.length === 0 || syncing || scanning || pulling}
                  title="Sync GitHub metadata"
                >
                  {syncing ? <Spinner size={13} /> : <Github size={15} />}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="icon-button"
                onClick={() => void loadStars(true)}
                disabled={starsLoading}
                title="Refresh stars"
              >
                <RefreshCw size={15} className={starsLoading ? "spin" : ""} />
              </button>
            )}
          </div>
        </header>
        {(pullStatus || syncStatus) && (
          <div className="sync-status">{pullStatus || syncStatus}</div>
        )}
        {syncReport && syncReport.skipped + syncReport.failed > 0 && (
          <button
            type="button"
            className="sync-issue-banner"
            onClick={() => setSyncReportOpen(true)}
          >
            <CircleAlert size={13} />
            Last Git sync: {syncReport.skipped} skipped, {syncReport.failed} failed.
            <span>Review</span>
          </button>
        )}
        {mode === "library" ? (
          <RepoList
            groups={groups}
            selectedId={selectedId}
            onSelect={(repo) => setSelectedId(repo.id)}
            scanning={scanning}
            hasRoot={activeRoots.length > 0}
            onOpenDirectory={handleOpenDirectory}
            showRoot={activeRoots.length > 1}
            rootLabels={rootLabels}
            query={search}
          />
        ) : (
          <StarList
            groups={starGroups}
            selectedName={selectedStarName}
            onSelect={(repo) => setSelectedStarName(repo.fullName)}
            loading={starsLoading}
            hasToken={Boolean(settings.githubToken)}
            error={starsError}
            onOpenSettings={() => setSettingsOpen(true)}
            onRefresh={() => void loadStars(true)}
            query={search}
          />
        )}
      </section>

      <main className="detail-pane">
        {mode === "library" ? (
          <RepoDetail
            details={details}
            loading={detailsLoading}
            onOpenPath={handleOpenPath}
            onRevealPath={handleRevealPath}
            onOpenEditor={handleOpenEditor}
            onOpenUrl={handleOpenUrl}
            onTagsChanged={handleTagsChanged}
            onPreviewFile={setPreviewPath}
            onPull={(path) => void handlePullRepository(path)}
            pulling={pulling && pullingPath === details?.path}
            query={search}
          />
        ) : selectedStar ? (
          <StarDetail
            repo={selectedStar}
            readme={starReadme}
            loading={starReadmeLoading}
            localMatch={localStarMatch}
            onOpenUrl={handleOpenUrl}
            onOpenLocal={(repo) => {
              setMode("library");
              setSelectedId(repo.id);
            }}
            onRefresh={refreshSelectedStar}
          />
        ) : (
          <div className="detail-loading">
            {starsLoading ? <Spinner size={22} /> : null}
          </div>
        )}
      </main>

      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={(next) => {
            if (next.githubToken !== settings.githubToken) {
              setStarsLoaded(false);
              setStarred([]);
              setSelectedStarName(null);
            }
            setSettings(next);
          }}
          onOpenUrl={handleOpenUrl}
          onNotify={notify}
          onCacheCleared={() => {
            setStarred([]);
            setStarsLoaded(false);
            setSelectedStarName(null);
            setStarReadme(null);
          }}
        />
      )}

      {cloneOpen && (
        <CloneDialog
          roots={Array.from(new Set([...activeRoots, ...settings.recentRoots]))}
          defaultRoot={activeRoots[0] ?? settings.recentRoots[0] ?? null}
          onClose={() => setCloneOpen(false)}
          onCloned={handleCloned}
          onNotify={notify}
        />
      )}

      {syncReportOpen && syncReport && (
        <SyncReportDialog
          report={syncReport}
          onClose={() => setSyncReportOpen(false)}
          onNotify={notify}
        />
      )}

      {previewPath && <FilePreview path={previewPath} onClose={() => setPreviewPath(null)} />}

      <div className="toast-stack">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.kind}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
