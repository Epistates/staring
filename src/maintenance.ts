import type { RepoSummary } from "./types";

/** How often background fetching wakes up; each wake fetches at most one repository. */
export const FETCH_TICK_MS = 60_000;
/** A repository is fetched again once its last fetch is this old. */
export const FETCH_STALE_AFTER = 4 * 3600;

/**
 * The repository background fetching should visit next: the one with a remote
 * that was fetched longest ago, never-fetched first, as long as it is stale
 * and wasn't already tried recently (a failing remote isn't retried every tick).
 */
export function nextToFetch(
  repos: RepoSummary[],
  now: number,
  attempted: ReadonlyMap<string, number>,
  staleAfter = FETCH_STALE_AFTER,
): RepoSummary | null {
  let best: RepoSummary | null = null;
  let bestAt = Infinity;
  for (const repo of repos) {
    if (!repo.remote) continue;
    const fetchedAt = repo.gitStatus.lastFetchedAt ?? 0;
    const triedAt = attempted.get(repo.path) ?? 0;
    if (now - Math.max(fetchedAt, triedAt) < staleAfter) continue;
    if (fetchedAt < bestAt) {
      best = repo;
      bestAt = fetchedAt;
    }
  }
  return best;
}
