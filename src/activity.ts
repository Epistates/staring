export const WEEK_SECONDS = 7 * 24 * 60 * 60;
export const ACTIVITY_WEEKS = 52;
/** 1970-01-05 00:00 UTC, the first Monday after the Unix epoch. */
const FIRST_MONDAY = 4 * 24 * 60 * 60;

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Start (Unix seconds) of the Monday-based UTC week containing `timestamp`. */
export function weekStart(timestamp: number): number {
  const offset = timestamp - FIRST_MONDAY;
  return FIRST_MONDAY + Math.floor(offset / WEEK_SECONDS) * WEEK_SECONDS;
}

interface ActivitySource {
  activity: number[];
  activityWeek: number;
}

/**
 * A repository's weekly commit counts re-aligned so the last entry is the
 * week starting at `endWeek`. Weeks the scan did not cover count as zero,
 * which keeps cached summaries from an older scan comparable.
 */
export function alignedActivity(
  repo: ActivitySource,
  endWeek: number,
  weeks = ACTIVITY_WEEKS,
): number[] {
  const result = new Array<number>(weeks).fill(0);
  const source = repo.activity ?? [];
  if (source.length === 0 || !repo.activityWeek) return result;
  const shift = Math.round((endWeek - repo.activityWeek) / WEEK_SECONDS);
  for (let index = 0; index < source.length; index += 1) {
    const target = index - shift - (source.length - weeks);
    if (target >= 0 && target < weeks) result[target] = source[index];
  }
  return result;
}

/** Commits in the last `weeks` weeks, counting from `endWeek`. */
export function recentCommits(repo: ActivitySource, endWeek: number, weeks: number): number {
  const aligned = alignedActivity(repo, endWeek);
  let total = 0;
  for (let index = Math.max(0, aligned.length - weeks); index < aligned.length; index += 1) {
    total += aligned[index];
  }
  return total;
}

/** Folds weekly counts into `buckets` equal groups (oldest first). */
export function foldActivity(values: number[], buckets: number): number[] {
  const size = Math.ceil(values.length / buckets);
  const result: number[] = [];
  for (let start = values.length - size * buckets; start < values.length; start += size) {
    let total = 0;
    for (let index = Math.max(0, start); index < start + size; index += 1) total += values[index] ?? 0;
    result.push(total);
  }
  return result;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function weekLabel(start: number): string {
  const date = new Date(start * 1000);
  return `week of ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

export function monthLabel(start: number): string {
  return MONTHS[new Date(start * 1000).getUTCMonth()];
}

/**
 * How many leading weeks of `alignedActivity(repo, endWeek)` were never
 * counted because the scan stopped at its commit limit. Zero when complete.
 */
export function uncountedWeeks(
  repo: { activityCutoff?: number },
  endWeek: number,
  weeks = ACTIVITY_WEEKS,
): number {
  if (!repo.activityCutoff) return 0;
  const first = endWeek - (weeks - 1) * WEEK_SECONDS;
  const index = Math.round((weekStart(repo.activityCutoff) - first) / WEEK_SECONDS);
  return Math.max(0, Math.min(weeks, index));
}
