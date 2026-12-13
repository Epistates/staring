import { useCallback, useEffect, useRef, useState } from "react";
import { api, onEvent } from "./api";
import { nowSeconds } from "./activity";
import { dirName, isWithinRoot, rootForPath } from "./paths";
import type { RepoSummary, ScanProgress, ScanResult, Settings, SettingsPatch } from "./types";

type Notify = (message: string, kind?: "info" | "error") => void;

const within = (path: string, roots: string[]) => roots.some((root) => isWithinRoot(path, root));

/**
 * The library: settings, the repositories in the active folders, and scans.
 * Cached summaries paint first; a scan then replaces them. Scans of
 * different folders can overlap; each replaces only its own folders.
 */
export function useLibrary(notify: Notify) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [missingRoots, setMissingRoots] = useState<string[]>([]);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [scansRunning, setScansRunning] = useState(0);
  const [lastScanAt, setLastScanAt] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const activeRef = useRef<string[]>([]);
  const scanCounter = useRef(0);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  useEffect(
    () =>
      onEvent<ScanProgress>("scan-progress", (payload) => {
        if (payload.scanId === scanCounter.current) setProgress(payload);
      }),
    [],
  );

  /** Replaces the repositories under `roots`, keeping only active folders. */
  const replaceUnder = useCallback((roots: string[], incoming: RepoSummary[]) => {
    setRepos((previous) => {
      const active = activeRef.current;
      const kept = previous.filter((repo) => !within(repo.path, roots));
      const added = incoming.filter((repo) => within(repo.path, active));
      return [...kept, ...added];
    });
  }, []);

  const scan = useCallback(
    async (roots: string[]): Promise<ScanResult | null> => {
      if (roots.length === 0) return null;
      const scanId = ++scanCounter.current;
      setScansRunning((count) => count + 1);
      setProgress(null);
      try {
        const result = await api.scanRoots(roots, scanId);
        replaceUnder(roots, result.repos);
        setMissingRoots((previous) => [
          ...previous.filter((root) => !roots.includes(root)),
          ...result.missing,
        ]);
        setLastScanAt(nowSeconds());
        return result;
      } catch (reason) {
        notifyRef.current(`Scan failed: ${String(reason)}`, "error");
        return null;
      } finally {
        setScansRunning((count) => count - 1);
      }
    },
    [replaceUnder],
  );

  /** Shows cached summaries for `roots` immediately, then scans them. */
  const load = useCallback(
    async (roots: string[]) => {
      if (roots.length === 0) return null;
      try {
        replaceUnder(roots, await api.cachedLibrary(roots));
      } catch {
        // A missing or unreadable cache only costs the instant first paint.
      }
      return scan(roots);
    },
    [replaceUnder, scan],
  );

  useEffect(() => {
    let cancelled = false;
    api
      .getSettings()
      .then(async (stored) => {
        if (cancelled) return;
        setSettings(stored);
        activeRef.current = stored.activeRoots;
        setLoaded(true);
        await load(stored.activeRoots);
      })
      .catch((reason) => {
        setLoaded(true);
        notifyRef.current(`Could not load settings: ${String(reason)}`, "error");
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const setActiveRoots = useCallback(
    async (next: string[]) => {
      const previous = activeRef.current;
      activeRef.current = next;
      setRepos((current) => current.filter((repo) => within(repo.path, next)));
      try {
        setSettings(await api.setActiveRoots(next));
      } catch (reason) {
        notifyRef.current(String(reason), "error");
      }
      const added = next.filter((root) => !previous.includes(root));
      if (added.length > 0) await load(added);
    },
    [load],
  );

  const forgetRoot = useCallback(async (root: string) => {
    try {
      const next = await api.forgetRoots([root]);
      activeRef.current = next.activeRoots;
      setSettings(next);
      setRepos((current) => current.filter((repo) => within(repo.path, next.activeRoots)));
      setMissingRoots((current) => current.filter((item) => item !== root));
    } catch (reason) {
      notifyRef.current(String(reason), "error");
    }
  }, []);

  const rescan = useCallback(() => scan(activeRef.current), [scan]);

  /** Re-reads specific repositories, dropping any that no longer exist. */
  const refresh = useCallback(async (paths: string[]) => {
    if (paths.length === 0) return [];
    const roots = activeRef.current;
    try {
      const updated = await api.refreshRepos(
        paths.map((path) => ({ path, root: rootForPath(path, roots) ?? dirName(path) })),
      );
      const byPath = new Map(updated.map((repo) => [repo.path, repo]));
      const requested = new Set(paths);
      setRepos((current) =>
        current.flatMap((repo) => {
          if (!requested.has(repo.path)) return [repo];
          const next = byPath.get(repo.path);
          return next ? [next] : [];
        }),
      );
      return updated;
    } catch (reason) {
      notifyRef.current(String(reason), "error");
      return [];
    }
  }, []);

  const updateRepos = useCallback((update: (repo: RepoSummary) => RepoSummary) => {
    setRepos((current) => {
      let changed = false;
      const next = current.map((repo) => {
        const result = update(repo);
        if (result !== repo) changed = true;
        return result;
      });
      return changed ? next : current;
    });
  }, []);

  const updateSettings = useCallback(async (patch: SettingsPatch) => {
    setSettings((current) => (current ? { ...current, ...patch } : current));
    try {
      setSettings(await api.updateSettings(patch));
    } catch (reason) {
      notifyRef.current(`Could not save settings: ${String(reason)}`, "error");
    }
  }, []);

  return {
    loaded,
    settings,
    setSettings,
    updateSettings,
    repos,
    activeRoots: settings?.activeRoots ?? [],
    missingRoots,
    scanning: scansRunning > 0,
    scanProgress: progress,
    lastScanAt,
    setActiveRoots,
    forgetRoot,
    rescan,
    scan,
    refresh,
    updateRepos,
  };
}
