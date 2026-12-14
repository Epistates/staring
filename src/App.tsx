import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "@fontsource-variable/fraunces/opsz.css";
import "./App.css";
import {
  ArrowDownToLine,
  Code2,
  Copy,
  Download,
  FolderOpen,
  FolderPlus,
  Github,
  Globe,
  History,
  Layers,
  LayoutDashboard,
  RefreshCw,
  Rows3,
  Settings as SettingsIcon,
  SquareTerminal,
  Star,
} from "lucide-react";
import { api, chooseDirectory, localFileUrl, onEvent, openExternal } from "./api";
import { nowSeconds, weekStart } from "./activity";
import { CloneField, type CloneFieldHandle } from "./components/CloneField";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { FilePreview } from "./components/FilePreview";
import { Overview } from "./components/Overview";
import { RepoDetail, type DetailTab, type RepoActions } from "./components/RepoDetail";
import { GROUPING_LABELS, RepoList, SORT_LABELS } from "./components/RepoList";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar, type ViewId } from "./components/Sidebar";
import { StarDetail, StarList, type StarFilter, type StarSort } from "./components/Stars";
import { SyncReportDialog } from "./components/SyncReportDialog";
import { Menu, ProgressBar, Spinner, Toasts, type MenuEntry, type Toast } from "./components/ui";
import { formatCount, plural, timeAgo } from "./format";
import {
  EMPTY_FACETS,
  SMART_VIEWS,
  SMART_VIEW_BY_ID,
  githubFullName,
  groupRepos,
  hasFacets,
  isSmartViewId,
  languageCounts,
  matchesFacets,
  remoteWebUrl,
  sortRepos,
  tagCounts,
  viewCounts,
  visibleOrder,
  type Facets,
  type RepoGroup,
} from "./library";
import { baseName, displayPath, isWithinRoot, rootForPath } from "./paths";
import { revealLabel } from "./platform";
import { localSearchFields, rankItems } from "./search";
import type {
  Density,
  GitHubRepo,
  GitRepoStatus,
  GitSyncReport,
  GitSyncResult,
  Grouping,
  InstalledApps,
  ProgressEvent,
  RepoDetails,
  RepoSummary,
  SortKey,
} from "./types";
import { FETCH_TICK_MS, nextToFetch } from "./maintenance";
import { useCloneQueue } from "./useCloneQueue";
import { useLibrary } from "./useLibrary";

const GROUPINGS = Object.keys(GROUPING_LABELS) as Grouping[];
const SORTS = Object.keys(SORT_LABELS) as SortKey[];
const DETAIL_TABS: DetailTab[] = ["overview", "files", "history", "dependencies"];
const DETAILS_CACHE_SIZE = 24;
const LIST_WIDTH = { min: 300, max: 560, fallback: 380 };

function stored<T extends string>(key: string, valid: (value: string) => value is T, fallback: T): T {
  const value = localStorage.getItem(key);
  return value && valid(value) ? value : fallback;
}

const isViewId = (value: string): value is ViewId =>
  value === "overview" || value === "stars" || isSmartViewId(value);
const isDetailTab = (value: string): value is DetailTab => DETAIL_TABS.includes(value as DetailTab);

function parseGrouping(value: string | undefined): Grouping {
  return GROUPINGS.includes(value as Grouping) ? (value as Grouping) : "age";
}

function parseSort(value: string | undefined): SortKey {
  return SORTS.includes(value as SortKey) ? (value as SortKey) : "activity";
}

function sameStatus(left: GitRepoStatus, right: GitRepoStatus): boolean {
  return (Object.keys(left) as (keyof GitRepoStatus)[]).every((key) => left[key] === right[key]);
}

function summaryOf(details: RepoDetails): RepoSummary {
  const { readmeMarkdown, manifestInfo, fileCount, recentCommits, changes, branches, remotes, ...summary } = details;
  return summary;
}

function shortAppName(name: string): string {
  return name === "Visual Studio Code" ? "VS Code" : name.replace(/ (CE|Preview)$/, "");
}

/** The current time in seconds, refreshed every minute so relative times stay true. */
function useNow(): number {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(nowSeconds()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

interface GitTask {
  operation: "pull" | "fetch";
  done: number;
  total: number;
  current: string;
}

function App() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const notify = useCallback((message: string, kind: Toast["kind"] = "info", action?: Toast["action"]) => {
    const id = ++toastId.current;
    setToasts((current) => [...current.slice(-3), { id, message, kind, action }]);
    window.setTimeout(
      () => setToasts((current) => current.filter((toast) => toast.id !== id)),
      kind === "error" || action ? 8000 : 3500,
    );
  }, []);

  const library = useLibrary(notify);
  const { settings, repos, activeRoots, updateRepos, refresh, rescan, scan, updateSettings } = library;
  const setLibraryRoots = library.setActiveRoots;
  const setLibrarySettings = library.setSettings;
  const libraryState = useRef({ scanning: library.scanning, lastScanAt: library.lastScanAt });
  libraryState.current = { scanning: library.scanning, lastScanAt: library.lastScanAt };
  const now = useNow();
  const endWeek = weekStart(now);

  const [view, setViewState] = useState<ViewId>(() => stored("staring.view", isViewId, "overview"));
  const [facets, setFacets] = useState<Facets>(EMPTY_FACETS);
  const [query, setQuery] = useState("");
  const [readmeMatches, setReadmeMatches] = useState<Map<string, string>>(new Map());
  const [readmeSearching, setReadmeSearching] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("staring.collapsed") ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const [selectedId, setSelectedId] = useState<string | null>(() => localStorage.getItem("staring.selected"));
  const [detailTab, setDetailTabState] = useState<DetailTab>(() => stored("staring.detailTab", isDetailTab, "overview"));
  const [details, setDetails] = useState<RepoDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [detailsVersion, setDetailsVersion] = useState(0);
  const detailsCache = useRef(new Map<string, RepoDetails>());

  const [gitTask, setGitTask] = useState<GitTask | null>(null);
  const [githubTask, setGithubTask] = useState<ProgressEvent | null>(null);
  const [lastReport, setLastReport] = useState<GitSyncReport | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  const [stars, setStars] = useState<GitHubRepo[] | null>(null);
  const [starsLoading, setStarsLoading] = useState(false);
  const [starsError, setStarsError] = useState<string | null>(null);
  const [starQuery, setStarQuery] = useState("");
  const [starFilter, setStarFilter] = useState<StarFilter>("all");
  const [starSort, setStarSort] = useState<StarSort>("starred");
  const [selectedStar, setSelectedStar] = useState<string | null>(null);
  const [starReadme, setStarReadme] = useState<string | null>(null);
  const [starReadmeLoading, setStarReadmeLoading] = useState(false);

  const [apps, setApps] = useState<InstalledApps | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const cloneField = useRef<CloneFieldHandle>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [rowMenu, setRowMenu] = useState<{ repo: RepoSummary; x: number; y: number } | null>(null);
  const [listWidth, setListWidth] = useState(() => {
    const value = Number(localStorage.getItem("staring.listWidth"));
    return value >= LIST_WIDTH.min && value <= LIST_WIDTH.max ? value : LIST_WIDTH.fallback;
  });

  const searchRef = useRef<HTMLInputElement>(null);
  const grouping = parseGrouping(settings?.grouping);
  const sort = parseSort(settings?.sort);
  const density: Density = settings?.density === "compact" ? "compact" : "comfortable";
  const hasToken = Boolean(settings?.githubToken);

  useEffect(() => localStorage.setItem("staring.view", view), [view]);
  useEffect(() => localStorage.setItem("staring.detailTab", detailTab), [detailTab]);
  useEffect(() => {
    if (selectedId) localStorage.setItem("staring.selected", selectedId);
  }, [selectedId]);
  useEffect(() => localStorage.setItem("staring.collapsed", JSON.stringify([...collapsed])), [collapsed]);
  useEffect(() => localStorage.setItem("staring.listWidth", String(listWidth)), [listWidth]);
  useEffect(() => {
    api.detectApps().then(setApps).catch(() => setApps({ editors: [], terminals: [] }));
  }, []);

  // ---------------------------------------------------------------- library views

  const starredNames = useMemo(
    () => (stars ? new Set(stars.map((star) => star.fullName.toLowerCase())) : null),
    [stars],
  );
  const libraryRepos = useMemo(() => {
    if (!starredNames) return repos;
    return repos.map((repo) => {
      const fullName = githubFullName(repo)?.toLowerCase();
      const starred = fullName ? starredNames.has(fullName) : false;
      return starred === repo.isStarred ? repo : { ...repo, isStarred: starred };
    });
  }, [repos, starredNames]);
  const byId = useMemo(() => new Map(libraryRepos.map((repo) => [repo.id, repo])), [libraryRepos]);
  const facetRepos = useMemo(
    () => (hasFacets(facets) ? libraryRepos.filter((repo) => matchesFacets(repo, facets)) : libraryRepos),
    [libraryRepos, facets],
  );
  const counts = useMemo(() => viewCounts(facetRepos, now), [facetRepos, now]);
  const smartView = SMART_VIEW_BY_ID.get(isSmartViewId(view) ? view : "all")!;
  const viewRepos = useMemo(
    () => facetRepos.filter((repo) => smartView.test(repo, now)),
    [facetRepos, smartView, now],
  );
  const trimmedQuery = query.trim();
  const ranked = useMemo(
    () => (trimmedQuery ? rankItems(viewRepos, trimmedQuery, localSearchFields) : null),
    [viewRepos, trimmedQuery],
  );
  const groups = useMemo<RepoGroup[]>(
    () =>
      ranked
        ? [{ key: "search", label: "", repos: ranked }]
        : groupRepos(sortRepos(viewRepos, sort, now), grouping, activeRoots, now),
    [ranked, viewRepos, sort, grouping, activeRoots, now],
  );
  const readmeOnly = useMemo(() => {
    if (!ranked || readmeMatches.size === 0) return [];
    const found = new Set(ranked.map((repo) => repo.id));
    return viewRepos.filter((repo) => readmeMatches.has(repo.id) && !found.has(repo.id));
  }, [ranked, readmeMatches, viewRepos]);
  const readmeSnippets = useMemo(() => {
    const snippets = new Map<string, string>();
    for (const repo of readmeOnly) snippets.set(repo.id, readmeMatches.get(repo.id) ?? "");
    return snippets;
  }, [readmeOnly, readmeMatches]);
  const order = useMemo(
    () => [...visibleOrder(groups, ranked ? new Set() : collapsed), ...readmeOnly],
    [groups, collapsed, ranked, readmeOnly],
  );
  const orderRef = useRef(order);
  orderRef.current = order;

  const languages = useMemo(() => languageCounts(libraryRepos), [libraryRepos]);
  const tags = useMemo(() => tagCounts(libraryRepos), [libraryRepos]);
  const rootCounts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const repo of libraryRepos) {
      const root = rootForPath(repo.path, activeRoots);
      if (root) result[root] = (result[root] ?? 0) + 1;
    }
    return result;
  }, [libraryRepos, activeRoots]);
  const showOwnership = useMemo(() => libraryRepos.some((repo) => repo.mine), [libraryRepos]);
  const localByFullName = useMemo(() => {
    const result = new Map<string, RepoSummary>();
    for (const repo of libraryRepos) {
      const fullName = githubFullName(repo);
      if (fullName && !result.has(fullName.toLowerCase())) result.set(fullName.toLowerCase(), repo);
    }
    return result;
  }, [libraryRepos]);

  const localNames = useMemo(() => new Set(localByFullName.keys()), [localByFullName]);
  const selected = selectedId ? (byId.get(selectedId) ?? null) : null;
  const inList = view !== "overview" && view !== "stars";

  // Keep a selection that belongs to what's on screen.
  const facetsKey = JSON.stringify(facets);
  useEffect(() => {
    if (!inList) return;
    const visible = orderRef.current;
    if (visible.length === 0) return;
    if (!selectedId || !visible.some((repo) => repo.id === selectedId)) setSelectedId(visible[0].id);
    // Only re-evaluate when the user changes what the list shows.
  }, [view, facetsKey, trimmedQuery, inList, order.length === 0]);

  // README full-text search, debounced, for repositories in the current view.
  const readmeEntries = useMemo(
    () => viewRepos.filter((repo) => repo.readmePath).map((repo) => ({ id: repo.id, readmePath: repo.readmePath })),
    [viewRepos],
  );
  const readmeKey = readmeEntries.map((entry) => entry.id).join("\n");
  const readmeEntriesRef = useRef(readmeEntries);
  readmeEntriesRef.current = readmeEntries;
  useEffect(() => {
    if (!inList || trimmedQuery.length < 2) {
      setReadmeMatches(new Map());
      setReadmeSearching(false);
      return;
    }
    let cancelled = false;
    setReadmeSearching(true);
    const timer = window.setTimeout(() => {
      api
        .searchReadmes(readmeEntriesRef.current, trimmedQuery)
        .then((matches) => {
          if (!cancelled) setReadmeMatches(new Map(matches.map((match) => [match.id, match.snippet])));
        })
        .catch(() => {
          if (!cancelled) setReadmeMatches(new Map());
        })
        .finally(() => {
          if (!cancelled) setReadmeSearching(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery, readmeKey, inList]);

  // ---------------------------------------------------------------- details

  useEffect(() => {
    if (!inList || !selected) return;
    const cached = detailsCache.current.get(selected.id);
    if (cached) setDetails(cached);
    setDetailsError(null);
    setDetailsLoading(true);
    let cancelled = false;
    const root = rootForPath(selected.path, activeRoots) ?? selected.path;
    const timer = window.setTimeout(
      () => {
        api
          .getRepoDetails(selected.path, root)
          .then((result) => {
            if (cancelled) return;
            const cache = detailsCache.current;
            cache.delete(result.id);
            cache.set(result.id, result);
            if (cache.size > DETAILS_CACHE_SIZE) cache.delete(cache.keys().next().value!);
            setDetails(result);
            // Details are fresher than the last scan; let the list catch up.
            const fresh = summaryOf(result);
            updateRepos((repo) =>
              repo.id === fresh.id &&
              (repo.lastModified !== fresh.lastModified ||
                !sameStatus(repo.gitStatus, fresh.gitStatus) ||
                repo.branch !== fresh.branch)
                ? fresh
                : repo,
            );
          })
          .catch((reason) => {
            if (!cancelled) setDetailsError(String(reason));
          })
          .finally(() => {
            if (!cancelled) setDetailsLoading(false);
          });
      },
      cached ? 300 : 80,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selected?.id, detailsVersion, inList]);

  const reloadDetails = useCallback((paths: string[]) => {
    for (const path of paths) detailsCache.current.delete(path);
    setDetailsVersion((version) => version + 1);
  }, []);

  // Coming back to the app: the selected repository may have changed underneath.
  const lastFocusScan = useRef(0);
  useEffect(() => {
    const onFocus = () => {
      setDetailsVersion((version) => version + 1);
      const { lastScanAt, scanning } = libraryState.current;
      const stale = lastScanAt !== null && nowSeconds() - lastScanAt > 15 * 60;
      if (stale && !scanning && nowSeconds() - lastFocusScan.current > 15 * 60) {
        lastFocusScan.current = nowSeconds();
        void rescan();
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [rescan]);

  // ---------------------------------------------------------------- actions

  const setView = useCallback((next: ViewId) => {
    setViewState(next);
    setRowMenu(null);
  }, []);

  const selectRepo = useCallback(
    (id: string) => {
      setSelectedId(id);
      setViewState((current) => {
        if (current !== "overview" && current !== "stars") {
          // Stay in the current view when the repository is part of it.
          const repo = byId.get(id);
          const view = SMART_VIEW_BY_ID.get(isSmartViewId(current) ? current : "all");
          if (repo && view?.test(repo, nowSeconds()) && matchesFacets(repo, facets)) return current;
        }
        return "all";
      });
      setQuery("");
      setFacets((current) => {
        const repo = byId.get(id);
        return repo && matchesFacets(repo, current) ? current : EMPTY_FACETS;
      });
    },
    [byId, facets],
  );

  const toggleFacet = useCallback((kind: keyof Facets, value: string) => {
    setFacets((current) => {
      const values = current[kind];
      return {
        ...current,
        [kind]: values.includes(value) ? values.filter((item) => item !== value) : [...values, value],
      };
    });
    setViewState((current) => (current === "overview" || current === "stars" ? "all" : current));
  }, []);

  const showFacet = useCallback((kind: keyof Facets, value: string) => {
    setFacets({ ...EMPTY_FACETS, [kind]: [value] });
    setQuery("");
    setViewState("all");
  }, []);

  const addRoot = useCallback(async () => {
    try {
      const root = await chooseDirectory(settings?.lastRoot ?? undefined);
      if (!root) return;
      if (activeRoots.includes(root)) {
        await scan([root]);
      } else {
        await setLibraryRoots([...activeRoots, root]);
      }
      notify(`Added ${baseName(root)}.`);
    } catch (reason) {
      notify(String(reason), "error");
    }
  }, [activeRoots, notify, scan, setLibraryRoots, settings?.lastRoot]);

  const toggleRoot = useCallback(
    (root: string) => {
      void setLibraryRoots(
        activeRoots.includes(root) ? activeRoots.filter((item) => item !== root) : [...activeRoots, root],
      );
    },
    [activeRoots, setLibraryRoots],
  );

  const cloneRoot =
    settings?.lastRoot && activeRoots.includes(settings.lastRoot) ? settings.lastRoot : (activeRoots[0] ?? null);
  const cloneQueue = useCloneQueue(async (job) => {
    if (job.state !== "cloned" || !job.path) return;
    const path = job.path;
    const covering = activeRoots.find((active) => isWithinRoot(job.root, active));
    if (covering) await scan([covering]);
    else await setLibraryRoots([...activeRoots, job.root]);
    notify(`Cloned ${job.name}.`, "info", { label: "Show", run: () => selectRepo(path) });
  });
  const showClone = (path: string) => {
    if (byId.has(path)) selectRepo(path);
    else notify(`${baseName(path)} is not in the library yet.`);
  };
  const cloneStar = (fullName: string) => {
    if (cloneRoot) cloneQueue.enqueue(cloneRoot, [fullName]);
    else cloneField.current?.focus(fullName);
  };

  const copy = useCallback(
    (text: string, label: string) => {
      navigator.clipboard
        .writeText(text)
        .then(() => notify(label))
        .catch((reason) => notify(String(reason), "error"));
    },
    [notify],
  );

  const openUrl = useCallback(
    (url: string) => {
      openExternal(url).catch((reason) => notify(String(reason), "error"));
    },
    [notify],
  );

  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const applyGitResults = useCallback(
    (results: GitSyncResult[]) => {
      const statuses = new Map(
        results.flatMap((result) => (result.status ? [[result.path, result.status] as const] : [])),
      );
      updateRepos((repo) => {
        const status = statuses.get(repo.path);
        return status && !sameStatus(status, repo.gitStatus) ? { ...repo, gitStatus: status } : repo;
      });
      const updated = results.filter((result) => result.state === "updated").map((result) => result.path);
      if (updated.length > 0) void refresh(updated);
      const current = selectedRef.current;
      if (current && results.some((result) => result.path === current)) reloadDetails([current]);
    },
    [refresh, reloadDetails, updateRepos],
  );

  const gitBusy = useRef(false);
  const runGit = useCallback(
    async (operation: "pull" | "fetch", paths: string[], options: { automatic?: boolean } = {}) => {
      if (gitBusy.current) {
        notify("Another Git operation is still running.");
        return;
      }
      if (paths.length === 0) {
        if (!options.automatic) {
          notify(
            operation === "pull"
              ? "Nothing to pull: no repository here tracks an upstream branch."
              : "Nothing to fetch: no repository here has a remote.",
          );
        }
        return;
      }
      gitBusy.current = true;
      setGitTask({ operation, done: 0, total: paths.length, current: "" });
      try {
        const report =
          operation === "pull"
            ? await api.pullRepositories(paths, Boolean(options.automatic))
            : await api.fetchRepositories(paths);
        applyGitResults(report.results);
        setLastReport(report);
        if (operation === "pull") api.getSettings().then(setLibrarySettings).catch(() => undefined);
        const details = { label: "Details", run: () => setReportOpen(true) };
        if (paths.length === 1) {
          const result = report.results[0];
          if (result) {
            notify(`${result.name}: ${result.message}`, result.state === "failed" ? "error" : "info");
          }
        } else if (operation === "fetch") {
          const parts = [`Fetched ${plural(report.results.length - report.skipped, "repository", "repositories")}.`];
          if (report.incoming > 0) parts.push(`${formatCount(report.incoming)} behind upstream.`);
          if (report.failed > 0) parts.push(`${formatCount(report.failed)} failed.`);
          notify(parts.join(" "), report.failed > 0 ? "error" : "info", details);
        } else if (!options.automatic || report.updated > 0 || report.failed > 0) {
          const parts = [`Pulled: ${formatCount(report.updated)} updated`];
          if (report.skipped > 0) parts.push(`${formatCount(report.skipped)} skipped`);
          if (report.failed > 0) parts.push(`${formatCount(report.failed)} failed`);
          notify(`${parts.join(", ")}.`, report.failed > 0 ? "error" : "info", details);
        }
      } catch (reason) {
        notify(String(reason), "error");
      } finally {
        gitBusy.current = false;
        setGitTask(null);
      }
    },
    [applyGitResults, notify, setLibrarySettings],
  );

  useEffect(
    () =>
      onEvent<ProgressEvent>("git-sync-progress", (payload) =>
        setGitTask((current) => (current ? { ...current, ...payload } : current)),
      ),
    [],
  );
  useEffect(() => onEvent<ProgressEvent>("github-sync-progress", (payload) => setGithubTask(payload)), []);

  const pullablePaths = useCallback(
    (list: RepoSummary[]) =>
      list.filter((repo) => repo.gitStatus.hasUpstream && !repo.gitStatus.detached).map((repo) => repo.path),
    [],
  );
  const fetchablePaths = useCallback(
    (list: RepoSummary[]) => list.filter((repo) => repo.remote).map((repo) => repo.path),
    [],
  );

  const pullAll = useCallback(() => void runGit("pull", pullablePaths(libraryRepos)), [libraryRepos, pullablePaths, runGit]);
  const fetchAll = useCallback(() => void runGit("fetch", fetchablePaths(libraryRepos)), [fetchablePaths, libraryRepos, runGit]);

  // Keep synced: pull on a schedule while the app is open.
  const autoSync = useRef<() => void>(() => undefined);
  autoSync.current = () => {
    if (!settings?.keepSynced || gitBusy.current || libraryState.current.scanning) return;
    const interval = Math.max(1, settings.syncIntervalHours) * 3600;
    if (settings.lastAutoSyncAt && nowSeconds() - settings.lastAutoSyncAt < interval) return;
    void runGit("pull", pullablePaths(libraryRepos), { automatic: true });
  };
  useEffect(() => {
    if (!settings?.keepSynced) return;
    const first = window.setTimeout(() => autoSync.current(), 20_000);
    const timer = window.setInterval(() => autoSync.current(), 10 * 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [settings?.keepSynced]);

  // Keep fetched: one quiet fetch a minute, stalest repository first, so
  // "to pull" counts stay current without touching any working copy.
  const fetchAttempts = useRef(new Map<string, number>());
  const backgroundFetch = useRef<() => void>(() => undefined);
  backgroundFetch.current = () => {
    if (!settings?.keepFetched || gitBusy.current || libraryState.current.scanning) return;
    if (document.hidden || !navigator.onLine) return;
    if (cloneQueue.jobs.some((job) => job.state === "queued" || job.state === "cloning")) return;
    const repo = nextToFetch(libraryRepos, nowSeconds(), fetchAttempts.current);
    if (!repo) return;
    fetchAttempts.current.set(repo.path, nowSeconds());
    gitBusy.current = true;
    api
      .fetchRepositories([repo.path])
      .then((report) => applyGitResults(report.results))
      // A failed background fetch is retried after the stale interval; the
      // repository's own Fetch button reports errors when asked.
      .catch(() => undefined)
      .finally(() => {
        gitBusy.current = false;
      });
  };
  useEffect(() => {
    if (!settings?.keepFetched) return;
    const timer = window.setInterval(() => backgroundFetch.current(), FETCH_TICK_MS);
    return () => window.clearInterval(timer);
  }, [settings?.keepFetched]);

  // GitHub details (descriptions, stars) for repositories hosted there.
  const githubBusy = useRef(false);
  const syncGithub = useCallback(
    async (list: RepoSummary[], quiet: boolean) => {
      if (githubBusy.current) return;
      if (!hasToken) {
        if (!quiet) notify("Add a GitHub token in Settings to load GitHub details.");
        return;
      }
      const names = Array.from(new Set(list.flatMap((repo) => githubFullName(repo) ?? [])));
      if (names.length === 0) return;
      githubBusy.current = true;
      setGithubTask({ done: 0, total: names.length, current: "" });
      try {
        const report = await api.githubSync(names);
        const byName = new Map(report.repos.map((repo) => [repo.fullName.toLowerCase(), repo]));
        updateRepos((repo) => {
          const github = byName.get(githubFullName(repo)?.toLowerCase() ?? "");
          if (!github || (repo.github?.updatedAt === github.updatedAt && repo.stars === github.stargazersCount)) {
            return repo;
          }
          return {
            ...repo,
            github,
            stars: github.stargazersCount,
            description: repo.description ?? github.description,
            summary: repo.summary ?? github.description,
          };
        });
        if (report.stopped) notify(`GitHub: ${report.stopped}`, "error");
        else if (!quiet) {
          notify(
            `Updated GitHub details for ${plural(report.repos.length, "repository", "repositories")}${
              report.issues.length > 0 ? `; ${formatCount(report.issues.length)} could not be read` : ""
            }.`,
          );
        }
      } catch (reason) {
        if (!quiet) notify(String(reason), "error");
      } finally {
        githubBusy.current = false;
        setGithubTask(null);
      }
    },
    [hasToken, notify, updateRepos],
  );

  // After the first scan, quietly fill in GitHub details from cache or the API.
  const githubSynced = useRef(false);
  const syncGithubRef = useRef(syncGithub);
  syncGithubRef.current = syncGithub;
  useEffect(() => {
    if (githubSynced.current || !hasToken || library.scanning || library.lastScanAt === null) return;
    githubSynced.current = true;
    void syncGithubRef.current(repos, true);
  }, [hasToken, library.scanning, library.lastScanAt, repos]);

  const actions: RepoActions = useMemo(
    () => ({
      openEditor: (path) => api.openInEditor(path).catch((reason) => notify(String(reason), "error")),
      openTerminal: (path) => api.openInTerminal(path).catch((reason) => notify(String(reason), "error")),
      reveal: (path) => api.revealPath(path).catch((reason) => notify(String(reason), "error")),
      openUrl,
      copy,
      pull: (repo) => void runGit("pull", [repo.path]),
      fetch: (repo) => void runGit("fetch", [repo.path]),
      refresh: (repo) => {
        void refresh([repo.path]).then(() => reloadDetails([repo.path]));
      },
      setTags: (repo, next) => {
        updateRepos((item) => (item.id === repo.id ? { ...item, tags: next } : item));
        setDetails((current) => (current && current.id === repo.id ? { ...current, tags: next } : current));
        detailsCache.current.delete(repo.id);
        api.setRepoTags(repo.path, next).catch((reason) => notify(String(reason), "error"));
      },
      filterFramework: (framework) => showFacet("frameworks", framework),
      previewFile: (path) => setPreviewPath(path),
    }),
    [copy, notify, openUrl, refresh, reloadDetails, runGit, showFacet, updateRepos],
  );

  const editorName = useMemo(() => {
    const chosen = settings?.editor
      ? (apps?.editors.find((editor) => editor.id === settings.editor)?.label ?? settings.editor)
      : apps?.editors[0]?.label;
    return chosen ? shortAppName(chosen) : "Editor";
  }, [apps, settings?.editor]);

  const rowMenuEntries = useCallback(
    (repo: RepoSummary): MenuEntry[] => {
      const web = remoteWebUrl(repo);
      return [
        { id: "editor", label: `Open in ${editorName}`, icon: Code2, shortcut: "⌘E", onSelect: () => actions.openEditor(repo.path) },
        { id: "terminal", label: "Open in Terminal", icon: SquareTerminal, shortcut: "⌘T", onSelect: () => actions.openTerminal(repo.path) },
        { id: "reveal", label: revealLabel(), icon: FolderOpen, shortcut: "⇧⌘R", onSelect: () => actions.reveal(repo.path) },
        ...(web
          ? [{ id: "web", label: web.includes("github.com") ? "Open on GitHub" : "Open remote", icon: web.includes("github.com") ? Github : Globe, onSelect: () => openUrl(web) }]
          : []),
        "separator",
        {
          id: "pull",
          label: "Pull",
          icon: ArrowDownToLine,
          disabled: !repo.gitStatus.hasUpstream || Boolean(gitTask),
          onSelect: () => actions.pull(repo),
        },
        { id: "fetch", label: "Fetch", icon: RefreshCw, disabled: !repo.remote || Boolean(gitTask), onSelect: () => actions.fetch(repo) },
        { id: "rescan", label: "Rescan", icon: History, onSelect: () => actions.refresh(repo) },
        "separator",
        { id: "copy-path", label: "Copy path", icon: Copy, onSelect: () => copy(repo.path, "Copied path") },
        ...(repo.remote ? [{ id: "copy-remote", label: "Copy remote URL", icon: Copy, onSelect: () => copy(repo.remote!.url, "Copied remote URL") }] : []),
      ];
    },
    [actions, copy, editorName, gitTask, openUrl],
  );

  const onRowContextMenu = useCallback((repo: RepoSummary, x: number, y: number) => setRowMenu({ repo, x, y }), []);
  const onSelectRow = useCallback((repo: RepoSummary) => setSelectedId(repo.id), []);
  const onOpenRow = useCallback((repo: RepoSummary) => actions.openEditor(repo.path), [actions]);
  const toggleGroup = useCallback((key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const locationFor = useCallback(
    (repo: RepoSummary) => {
      const parent = repo.relativePath.split("/").slice(0, -1).join("/");
      if (grouping === "folder") return null;
      const multipleRoots = activeRoots.length > 1 && grouping !== "root";
      const rootLabel = multipleRoots ? baseName(rootForPath(repo.path, activeRoots) ?? "") : "";
      return [rootLabel, parent].filter(Boolean).join("/") || null;
    },
    [activeRoots, grouping],
  );

  // ---------------------------------------------------------------- stars

  const loadStars = useCallback(
    async (refresh: boolean) => {
      if (!hasToken) return;
      setStarsLoading(true);
      setStarsError(null);
      try {
        setStars(await api.githubStarred(refresh));
      } catch (reason) {
        setStarsError(String(reason));
      } finally {
        setStarsLoading(false);
      }
    },
    [hasToken],
  );

  useEffect(() => {
    if (view === "stars" && stars === null && hasToken && !starsLoading && !starsError) void loadStars(false);
  }, [view, stars, hasToken, starsLoading, starsError, loadStars]);

  const visibleStars = useMemo(() => {
    if (!stars) return [];
    let list = starQuery.trim()
      ? rankItems(stars, starQuery.trim(), (star) => [
          { text: star.name, weight: 5 },
          { text: star.owner, weight: 3 },
          { text: star.description ?? "", weight: 2 },
          { text: star.topics.join(" "), weight: 3 },
          { text: star.language ?? "", weight: 2 },
        ])
      : [...stars];
    if (starFilter !== "all") {
      list = list.filter((star) => localByFullName.has(star.fullName.toLowerCase()) === (starFilter === "local"));
    }
    if (!starQuery.trim()) {
      if (starSort === "stars") list.sort((left, right) => right.stargazersCount - left.stargazersCount);
      else if (starSort === "pushed") list.sort((left, right) => (right.pushedAt ?? "").localeCompare(left.pushedAt ?? ""));
      else if (starSort === "name") list.sort((left, right) => left.fullName.localeCompare(right.fullName));
    }
    return list;
  }, [stars, starQuery, starFilter, starSort, localByFullName]);

  const currentStar = useMemo(
    () => visibleStars.find((star) => star.fullName === selectedStar) ?? null,
    [visibleStars, selectedStar],
  );

  useEffect(() => {
    if (view !== "stars") return;
    if (!currentStar && visibleStars.length > 0) setSelectedStar(visibleStars[0].fullName);
  }, [view, currentStar, visibleStars]);

  useEffect(() => {
    if (!currentStar || view !== "stars") return;
    let cancelled = false;
    setStarReadme(null);
    setStarReadmeLoading(true);
    const timer = window.setTimeout(() => {
      api
        .githubReadme(currentStar.owner, currentStar.name, false)
        .then((readme) => {
          if (!cancelled) setStarReadme(readme);
        })
        .catch(() => {
          if (!cancelled) setStarReadme(null);
        })
        .finally(() => {
          if (!cancelled) setStarReadmeLoading(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [currentStar, view]);

  const refreshStar = useCallback(async () => {
    if (!currentStar) return;
    try {
      const [repo, readme] = await Promise.all([
        api.githubRepo(currentStar.owner, currentStar.name, true),
        api.githubReadme(currentStar.owner, currentStar.name, true).catch(() => null),
      ]);
      setStars((current) => current?.map((star) => (star.fullName === repo.fullName ? repo : star)) ?? current);
      setStarReadme(readme);
    } catch (reason) {
      notify(String(reason), "error");
    }
  }, [currentStar, notify]);

  // ---------------------------------------------------------------- keyboard

  const moveSelection = useCallback(
    (delta: number) => {
      if (view === "stars") {
        if (visibleStars.length === 0) return;
        const index = visibleStars.findIndex((star) => star.fullName === selectedStar);
        const next = visibleStars[Math.max(0, Math.min(visibleStars.length - 1, index + delta))];
        if (next) setSelectedStar(next.fullName);
        return;
      }
      const list = orderRef.current;
      if (list.length === 0) return;
      const index = list.findIndex((repo) => repo.id === selectedId);
      const next = list[index < 0 ? 0 : Math.max(0, Math.min(list.length - 1, index + delta))];
      if (next) setSelectedId(next.id);
    },
    [selectedId, selectedStar, view, visibleStars],
  );

  const modalOpen = settingsOpen || paletteOpen || Boolean(previewPath) || reportOpen;
  const keyState = useRef({ modalOpen, selected, view, moveSelection, actions, addRoot, inList, query, starQuery });
  keyState.current = { modalOpen, selected, view, moveSelection, actions, addRoot, inList, query, starQuery };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const state = keyState.current;
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (command && key === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (state.modalOpen) return;

      if (command && key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (command && key === "o") {
        event.preventDefault();
        void state.addRoot();
      } else if (command && key === "f" && !event.shiftKey) {
        event.preventDefault();
        if (state.view === "overview") setViewState("all");
        window.setTimeout(() => searchRef.current?.select(), 0);
      } else if (command && key === "r" && event.shiftKey) {
        event.preventDefault();
        if (state.selected && state.inList) state.actions.reveal(state.selected.path);
      } else if (command && key === "r") {
        event.preventDefault();
        void rescan();
      } else if (command && key === "e") {
        event.preventDefault();
        if (state.selected && state.inList) state.actions.openEditor(state.selected.path);
      } else if (command && key === "t") {
        event.preventDefault();
        if (state.selected && state.inList) state.actions.openTerminal(state.selected.path);
      } else if (command && /^[1-4]$/.test(key) && state.inList) {
        event.preventDefault();
        setDetailTabState(DETAIL_TABS[Number(key) - 1]);
      } else if (typing) {
        if (target === searchRef.current) {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            state.moveSelection(event.key === "ArrowDown" ? 1 : -1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            if (state.view === "stars" ? state.starQuery : state.query) {
              if (state.view === "stars") setStarQuery("");
              else setQuery("");
            } else {
              searchRef.current?.blur();
            }
          } else if (event.key === "Enter" && state.selected && state.inList) {
            event.preventDefault();
            searchRef.current?.blur();
          }
        }
      } else if (!command && !event.altKey) {
        if (event.key === "/") {
          event.preventDefault();
          if (state.view === "overview") setViewState("all");
          window.setTimeout(() => searchRef.current?.focus(), 0);
        } else if (event.key === "ArrowDown" || key === "j") {
          event.preventDefault();
          state.moveSelection(1);
        } else if (event.key === "ArrowUp" || key === "k") {
          event.preventDefault();
          state.moveSelection(-1);
        } else if (event.key === "Escape" && (state.query || state.starQuery)) {
          setQuery("");
          setStarQuery("");
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [rescan]);

  // ---------------------------------------------------------------- palette

  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    if (!paletteOpen) return [];
    const commands: PaletteCommand[] = [
      { id: "view-overview", section: "Go to", label: "Overview", icon: LayoutDashboard, run: () => setView("overview") },
      ...SMART_VIEWS.filter((item) => showOwnership || (item.id !== "mine" && item.id !== "others")).map((item) => ({
        id: `view-${item.id}`,
        section: "Go to",
        label: item.label,
        icon: Layers,
        keywords: item.description,
        run: () => setView(item.id),
      })),
      { id: "view-stars", section: "Go to", label: "GitHub Stars", icon: Star, run: () => setView("stars") },
      { id: "add-root", section: "Library", label: "Add folder…", icon: FolderPlus, shortcut: "⌘O", run: () => void addRoot() },
      { id: "clone", section: "Library", label: "Clone repositories…", icon: Download, run: () => window.setTimeout(() => cloneField.current?.focus(), 0) },
      { id: "rescan", section: "Library", label: "Rescan all folders", icon: RefreshCw, shortcut: "⌘R", run: () => void rescan() },
      { id: "fetch-all", section: "Library", label: "Fetch all remotes", icon: RefreshCw, keywords: "git sync", run: fetchAll, disabled: Boolean(gitTask) },
      { id: "pull-all", section: "Library", label: "Pull all (fast-forward only)", icon: ArrowDownToLine, keywords: "git sync update", run: pullAll, disabled: Boolean(gitTask) },
      { id: "github-sync", section: "Library", label: "Refresh GitHub details", icon: Github, keywords: "stars descriptions", run: () => void syncGithub(libraryRepos, false), disabled: !hasToken },
      {
        id: "density",
        section: "View",
        label: density === "compact" ? "Use comfortable rows" : "Use compact rows",
        icon: Rows3,
        run: () => void updateSettings({ density: density === "compact" ? "comfortable" : "compact" }),
      },
      ...GROUPINGS.map((value) => ({
        id: `group-${value}`,
        section: "View",
        label: `Group by ${GROUPING_LABELS[value].toLowerCase()}`,
        keywords: "group",
        run: () => void updateSettings({ grouping: value }),
        disabled: grouping === value,
      })),
      ...SORTS.map((value) => ({
        id: `sort-${value}`,
        section: "View",
        label: `Sort by ${SORT_LABELS[value].toLowerCase()}`,
        keywords: "sort order",
        run: () => void updateSettings({ sort: value }),
        disabled: sort === value,
      })),
      { id: "settings", section: "App", label: "Settings…", icon: SettingsIcon, shortcut: "⌘,", run: () => setSettingsOpen(true) },
    ];
    if (lastReport) {
      commands.push({
        id: "last-report",
        section: "Library",
        label: `Show last ${lastReport.operation} results`,
        icon: History,
        run: () => setReportOpen(true),
      });
    }
    if (selected && inList) {
      const repo = selected;
      const web = remoteWebUrl(repo);
      commands.unshift(
        { id: "repo-editor", section: repo.name, label: `Open in ${editorName}`, icon: Code2, shortcut: "⌘E", run: () => actions.openEditor(repo.path) },
        { id: "repo-terminal", section: repo.name, label: "Open in Terminal", icon: SquareTerminal, shortcut: "⌘T", run: () => actions.openTerminal(repo.path) },
        { id: "repo-reveal", section: repo.name, label: revealLabel(), icon: FolderOpen, shortcut: "⇧⌘R", run: () => actions.reveal(repo.path) },
        ...(web ? [{ id: "repo-web", section: repo.name, label: "Open remote in browser", icon: Globe, run: () => openUrl(web) }] : []),
        { id: "repo-pull", section: repo.name, label: "Pull", icon: ArrowDownToLine, run: () => actions.pull(repo), disabled: !repo.gitStatus.hasUpstream || Boolean(gitTask) },
        { id: "repo-fetch", section: repo.name, label: "Fetch", icon: RefreshCw, run: () => actions.fetch(repo), disabled: !repo.remote || Boolean(gitTask) },
        { id: "repo-copy", section: repo.name, label: "Copy path", icon: Copy, run: () => copy(repo.path, "Copied path") },
      );
    }
    return commands;
  }, [actions, addRoot, copy, density, editorName, fetchAll, gitTask, grouping, hasToken, inList, lastReport, libraryRepos, openUrl, paletteOpen, pullAll, rescan, selected, setView, showOwnership, sort, syncGithub, updateSettings]);

  // ---------------------------------------------------------------- layout

  const startResize = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = listWidth;
      const move = (moveEvent: PointerEvent) => {
        const next = Math.round(startWidth + moveEvent.clientX - startX);
        setListWidth(Math.max(LIST_WIDTH.min, Math.min(LIST_WIDTH.max, next)));
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        document.body.classList.remove("resizing");
      };
      document.body.classList.add("resizing");
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [listWidth],
  );

  const splitter = (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize list"
      onPointerDown={startResize}
      onDoubleClick={() => setListWidth(LIST_WIDTH.fallback)}
    />
  );

  const status = (() => {
    if (library.scanning) {
      const progress = library.scanProgress;
      return (
        <div className="status-line">
          <Spinner size={11} />
          <span className="status-text">
            Scanning{progress ? ` · ${formatCount(progress.found)} found` : "…"}
            {progress?.current && <span className="status-current">{progress.current}</span>}
          </span>
        </div>
      );
    }
    if (gitTask) {
      return (
        <div className="status-line stacked">
          <span className="status-text">
            {gitTask.operation === "pull" ? "Pulling" : "Fetching"} {formatCount(Math.min(gitTask.done, gitTask.total))} of{" "}
            {formatCount(gitTask.total)}
            {gitTask.current && <span className="status-current">{gitTask.current}</span>}
          </span>
          <ProgressBar value={gitTask.done} total={gitTask.total} />
        </div>
      );
    }
    if (githubTask) {
      return (
        <div className="status-line stacked">
          <span className="status-text">
            GitHub details {formatCount(githubTask.done)} of {formatCount(githubTask.total)}
          </span>
          <ProgressBar value={githubTask.done} total={githubTask.total} />
        </div>
      );
    }
    const issues = lastReport ? lastReport.failed + lastReport.skipped : 0;
    return (
      <div className="status-line">
        {lastReport && issues > 0 ? (
          <button type="button" className="status-link" onClick={() => setReportOpen(true)}>
            {plural(issues, `${lastReport.operation} issue`)}
          </button>
        ) : (
          <span className="status-text faint">
            {library.lastScanAt ? `Scanned ${timeAgo(library.lastScanAt)}` : library.loaded ? "" : "Loading…"}
          </span>
        )}
        {libraryRepos.length > 0 && (
          <span className="status-actions">
            <button type="button" className="status-link" onClick={fetchAll} title="Fetch every remote (doesn't change working trees)">
              Fetch
            </button>
            <button type="button" className="status-link" onClick={pullAll} title="Fast-forward every clean branch that tracks an upstream">
              Pull
            </button>
          </span>
        )}
      </div>
    );
  })();

  const listTitle = smartView.label;
  const tagSuggestions = useMemo(() => tags.map((tag) => tag.name), [tags]);

  let workspace: React.ReactNode;
  if (view === "overview") {
    workspace = (
      <Overview
        repos={facetRepos}
        roots={activeRoots}
        counts={counts}
        now={now}
        scanning={library.scanning}
        lastScanAt={library.lastScanAt}
        hasRoots={activeRoots.length > 0 || (settings?.recentRoots.length ?? 0) > 0}
        onSelectView={setView}
        onSelectRepo={selectRepo}
        onFilterLanguage={(language) => showFacet("languages", language)}
        onFilterFramework={(framework) => showFacet("frameworks", framework)}
        onAddRoot={() => void addRoot()}
        onRescan={() => void rescan()}
        onFetchAll={fetchAll}
        fetching={gitTask?.operation === "fetch"}
        cloneField={
          <CloneField
            variant="wide"
            roots={[...activeRoots, ...(settings?.recentRoots ?? [])]}
            defaultRoot={cloneRoot}
            onClone={cloneQueue.enqueue}
            onDismiss={cloneQueue.dismiss}
            onShow={showClone}
            onNotify={notify}
          />
        }
      />
    );
  } else if (view === "stars") {
    workspace = (
      <>
        <StarList
          stars={visibleStars}
          loading={starsLoading}
          error={starsError}
          hasToken={hasToken}
          selected={currentStar?.fullName ?? null}
          query={starQuery}
          onQuery={setStarQuery}
          onSelect={setSelectedStar}
          filter={starFilter}
          onFilter={setStarFilter}
          sort={starSort}
          onSort={setStarSort}
          localNames={localNames}
          onRefresh={() => void loadStars(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          searchRef={searchRef}
        />
        {splitter}
        <StarDetail
          repo={currentStar}
          readme={starReadme}
          loading={starReadmeLoading}
          localCopy={currentStar ? (localByFullName.get(currentStar.fullName.toLowerCase()) ?? null) : null}
          onOpenUrl={openUrl}
          onClone={(star) => cloneStar(star.fullName)}
          onShowLocal={(repo) => selectRepo(repo.id)}
          onRefresh={() => void refreshStar()}
        />
      </>
    );
  } else {
    workspace = (
      <>
        <RepoList
          title={listTitle}
          description={smartView.description}
          totalCount={viewRepos.length}
          groups={groups}
          readmeOnly={readmeOnly}
          readmeSnippets={readmeSnippets}
          readmeSearching={readmeSearching}
          selectedId={selectedId}
          query={query}
          setQuery={setQuery}
          searchRef={searchRef}
          facets={facets}
          onToggleFacet={toggleFacet}
          onClearFilters={() => {
            setQuery("");
            setFacets(EMPTY_FACETS);
          }}
          grouping={grouping}
          setGrouping={(value) => void updateSettings({ grouping: value })}
          sort={sort}
          setSort={(value) => void updateSettings({ sort: value })}
          density={density}
          setDensity={(value) => void updateSettings({ density: value })}
          collapsed={ranked ? new Set() : collapsed}
          onToggleGroup={toggleGroup}
          locationFor={locationFor}
          endWeek={endWeek}
          onSelect={onSelectRow}
          onOpen={onOpenRow}
          onContextMenu={onRowContextMenu}
          hasRoots={activeRoots.length > 0}
          scanning={library.scanning}
          onAddRoot={() => void addRoot()}
        />
        {splitter}
        <RepoDetail
          summary={selected}
          details={details}
          loading={detailsLoading}
          error={detailsError}
          query={trimmedQuery}
          tab={detailTab}
          setTab={setDetailTabState}
          actions={actions}
          pulling={gitTask?.operation === "pull"}
          fetching={gitTask?.operation === "fetch"}
          editorName={editorName}
          tagSuggestions={tagSuggestions}
          localFileUrl={localFileUrl}
        />
      </>
    );
  }

  return (
    <div className="app">
      <Sidebar
        view={view}
        onSelectView={setView}
        counts={counts}
        showOwnership={showOwnership}
        recentRoots={settings?.recentRoots ?? []}
        activeRoots={activeRoots}
        rootCounts={rootCounts}
        missingRoots={library.missingRoots}
        onToggleRoot={toggleRoot}
        onOnlyRoot={(root) => void setLibraryRoots([root])}
        onForgetRoot={(root) => void library.forgetRoot(root)}
        onRevealRoot={(root) => actions.reveal(root)}
        onAddRoot={() => void addRoot()}
        cloneField={
          <CloneField
            ref={cloneField}
            roots={[...activeRoots, ...(settings?.recentRoots ?? [])]}
            defaultRoot={cloneRoot}
            jobs={cloneQueue.jobs}
            onClone={cloneQueue.enqueue}
            onDismiss={cloneQueue.dismiss}
            onShow={showClone}
            onNotify={notify}
          />
        }
        languages={languages}
        tags={tags}
        facets={facets}
        onToggleFacet={toggleFacet}
        starsCount={stars ? stars.length : null}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenPalette={() => setPaletteOpen(true)}
        status={status}
      />
      <div
        className={view === "overview" ? "workspace overview" : "workspace"}
        style={{ ["--list-width" as string]: `${listWidth}px` }}
      >
        {workspace}
      </div>

      {rowMenu && (
        <Menu x={rowMenu.x} y={rowMenu.y} entries={rowMenuEntries(rowMenu.repo)} onClose={() => setRowMenu(null)} />
      )}
      {paletteOpen && (
        <CommandPalette
          commands={paletteCommands}
          repos={libraryRepos}
          onSelectRepo={(repo) => selectRepo(repo.id)}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {settingsOpen && settings && (
        <SettingsDialog
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={(next) => {
            const tokenAdded = !settings.githubToken && next.githubToken;
            setLibrarySettings(next);
            if (next.githubToken !== settings.githubToken) {
              setStars(null);
              setStarsError(null);
            }
            if (tokenAdded) {
              githubSynced.current = true;
              window.setTimeout(() => void syncGithubRef.current(repos, true), 0);
            }
          }}
          onOpenUrl={openUrl}
          onNotify={notify}
          onCacheCleared={() => {
            setStars(null);
            setStarsError(null);
          }}
        />
      )}
      {previewPath && (
        <FilePreview path={previewPath} onClose={() => setPreviewPath(null)} localFileUrl={localFileUrl} onOpenUrl={openUrl} />
      )}
      {reportOpen && lastReport && (
        <SyncReportDialog
          report={lastReport}
          onClose={() => setReportOpen(false)}
          onNotify={notify}
          onSelectRepo={(path) => {
            if (byId.has(path)) selectRepo(path);
          }}
          onPullIncoming={lastReport.operation === "fetch" ? (paths) => void runGit("pull", paths) : undefined}
        />
      )}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((current) => current.filter((toast) => toast.id !== id))} />
      {!library.loaded && (
        <div className="boot" aria-hidden>
          <Spinner size={18} />
        </div>
      )}
      {settings && activeRoots.length === 0 && settings.recentRoots.length > 0 && view !== "overview" && view !== "stars" && (
        <div className="hint-bar">
          All folders are hidden. Show one in the sidebar, or{" "}
          <button type="button" className="link-button" onClick={() => void setLibraryRoots(settings.recentRoots)}>
            show all {formatCount(settings.recentRoots.length)}
          </button>
          .
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {selected && inList ? `${selected.name}, ${displayPath(selected.path)}` : ""}
      </span>
    </div>
  );
}

export default App;
