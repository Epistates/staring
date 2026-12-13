import { ACTIVITY_WEEKS, alignedActivity, recentCommits, uncountedWeeks, weekStart } from "./activity";
import { baseName, rootForPath } from "./paths";
import type { Grouping, RepoSummary, SortKey } from "./types";

const DAY = 24 * 60 * 60;

export type SmartViewId =
  | "all"
  | "recent"
  | "mine"
  | "others"
  | "dormant"
  | "uncommitted"
  | "unpushed"
  | "stashed"
  | "behind"
  | "noRemote"
  | "offTrack";

export interface SmartView {
  id: SmartViewId;
  label: string;
  description: string;
  section: "library" | "attention";
  test: (repo: RepoSummary, now: number) => boolean;
}

export const isUncommitted = (repo: RepoSummary) =>
  repo.gitStatus.dirty || repo.gitStatus.conflicted;
export const isUnpushed = (repo: RepoSummary) => repo.gitStatus.ahead > 0;
export const isBehind = (repo: RepoSummary) => repo.gitStatus.behind > 0;
export const hasNoRemote = (repo: RepoSummary) => repo.remote === null;
/** A remote exists but the checkout is detached or its branch tracks nothing. */
export const isOffTrack = (repo: RepoSummary) =>
  repo.remote !== null && (repo.gitStatus.detached || !repo.gitStatus.hasUpstream);

/** Work that exists only on this machine. */
export function isAtRisk(repo: RepoSummary): boolean {
  return (
    isUncommitted(repo) ||
    isUnpushed(repo) ||
    repo.gitStatus.stashes > 0 ||
    hasNoRemote(repo)
  );
}

export function needsAttention(repo: RepoSummary): boolean {
  return isUncommitted(repo) || isUnpushed(repo) || isBehind(repo) || repo.gitStatus.stashes > 0;
}

export function daysSinceActivity(repo: RepoSummary, now: number): number {
  if (!repo.lastModified) return Number.POSITIVE_INFINITY;
  return (now - repo.lastModified) / DAY;
}

export const SMART_VIEWS: SmartView[] = [
  {
    id: "all",
    label: "All repositories",
    description: "Every repository in the active folders",
    section: "library",
    test: () => true,
  },
  {
    id: "recent",
    label: "Recently active",
    description: "Commits in the last 30 days",
    section: "library",
    test: (repo, now) => daysSinceActivity(repo, now) <= 30,
  },
  {
    id: "mine",
    label: "Yours",
    description: "Recent history includes commits by your Git identity",
    section: "library",
    test: (repo) => repo.mine,
  },
  {
    id: "others",
    label: "From others",
    description: "No recent commits by your Git identity",
    section: "library",
    test: (repo) => !repo.mine,
  },
  {
    id: "dormant",
    label: "Dormant",
    description: "No commits in over a year",
    section: "library",
    test: (repo, now) => daysSinceActivity(repo, now) > 365,
  },
  {
    id: "uncommitted",
    label: "Uncommitted",
    description: "Changed or untracked files not yet committed",
    section: "attention",
    test: isUncommitted,
  },
  {
    id: "unpushed",
    label: "Unpushed",
    description: "Commits that are not on the upstream branch",
    section: "attention",
    test: isUnpushed,
  },
  {
    id: "stashed",
    label: "Stashed",
    description: "Work saved in git stash",
    section: "attention",
    test: (repo) => repo.gitStatus.stashes > 0,
  },
  {
    id: "behind",
    label: "Behind",
    description: "The upstream branch has commits to pull",
    section: "attention",
    test: isBehind,
  },
  {
    id: "noRemote",
    label: "No remote",
    description: "Not backed up to any remote",
    section: "attention",
    test: hasNoRemote,
  },
  {
    id: "offTrack",
    label: "Not tracking",
    description: "Detached HEAD, or a branch without an upstream",
    section: "attention",
    test: isOffTrack,
  },
];

export const SMART_VIEW_BY_ID = new Map(SMART_VIEWS.map((view) => [view.id, view]));

export function isSmartViewId(value: string): value is SmartViewId {
  return SMART_VIEW_BY_ID.has(value as SmartViewId);
}

export interface Facets {
  languages: string[];
  tags: string[];
  frameworks: string[];
}

export const EMPTY_FACETS: Facets = { languages: [], tags: [], frameworks: [] };

export function hasFacets(facets: Facets): boolean {
  return facets.languages.length + facets.tags.length + facets.frameworks.length > 0;
}

/** Facet values combine with OR inside a facet and AND across facets. */
export function matchesFacets(repo: RepoSummary, facets: Facets): boolean {
  if (facets.languages.length > 0 && !facets.languages.includes(repo.primaryLanguage ?? "")) {
    return false;
  }
  if (facets.tags.length > 0 && !facets.tags.some((tag) => repo.tags.includes(tag))) {
    return false;
  }
  if (
    facets.frameworks.length > 0 &&
    !facets.frameworks.some((framework) => repo.frameworks.includes(framework))
  ) {
    return false;
  }
  return true;
}

export function viewCounts(repos: RepoSummary[], now: number): Record<SmartViewId, number> {
  const counts = Object.fromEntries(SMART_VIEWS.map((view) => [view.id, 0])) as Record<
    SmartViewId,
    number
  >;
  for (const repo of repos) {
    for (const view of SMART_VIEWS) {
      if (view.test(repo, now)) counts[view.id] += 1;
    }
  }
  return counts;
}

function byName(left: RepoSummary, right: RepoSummary): number {
  return (
    left.name.localeCompare(right.name, undefined, { sensitivity: "base" }) ||
    left.path.localeCompare(right.path)
  );
}

export function sortRepos(repos: RepoSummary[], sort: SortKey, now: number): RepoSummary[] {
  const sorted = [...repos];
  const endWeek = weekStart(now);
  switch (sort) {
    case "activity":
      sorted.sort((left, right) => right.lastModified - left.lastModified || byName(left, right));
      break;
    case "busy": {
      const busy = new Map(sorted.map((repo) => [repo.id, recentCommits(repo, endWeek, 12)]));
      sorted.sort(
        (left, right) =>
          (busy.get(right.id) ?? 0) - (busy.get(left.id) ?? 0) ||
          right.lastModified - left.lastModified ||
          byName(left, right),
      );
      break;
    }
    case "stars":
      sorted.sort((left, right) => (right.stars ?? -1) - (left.stars ?? -1) || byName(left, right));
      break;
    case "language":
      sorted.sort(
        (left, right) =>
          (left.primaryLanguage ?? "￿").localeCompare(right.primaryLanguage ?? "￿") ||
          byName(left, right),
      );
      break;
    default:
      sorted.sort(byName);
  }
  return sorted;
}

export interface AgeBucket {
  id: "week" | "month" | "quarter" | "year" | "older" | "never";
  label: string;
  maxDays: number;
}

export const AGE_BUCKETS: AgeBucket[] = [
  { id: "week", label: "This week", maxDays: 7 },
  { id: "month", label: "This month", maxDays: 30 },
  { id: "quarter", label: "Last 3 months", maxDays: 91 },
  { id: "year", label: "This year", maxDays: 365 },
  { id: "older", label: "Over a year ago", maxDays: Number.POSITIVE_INFINITY },
  { id: "never", label: "No commits", maxDays: Number.NaN },
];

export function ageBucket(repo: RepoSummary, now: number): AgeBucket {
  if (!repo.lastModified) return AGE_BUCKETS[AGE_BUCKETS.length - 1];
  const days = daysSinceActivity(repo, now);
  return AGE_BUCKETS.find((bucket) => days <= bucket.maxDays) ?? AGE_BUCKETS[4];
}

export interface RepoGroup {
  key: string;
  label: string;
  repos: RepoSummary[];
}

const LAST_LABELS = new Set(["Other", "Untagged", "Local only", "No language"]);

export function groupRepos(
  repos: RepoSummary[],
  grouping: Grouping,
  roots: string[],
  now: number,
): RepoGroup[] {
  if (grouping === "none") return [{ key: "all", label: "", repos }];
  const groups = new Map<string, RepoGroup>();
  const add = (key: string, label: string, repo: RepoSummary) => {
    const existing = groups.get(key);
    if (existing) existing.repos.push(repo);
    else groups.set(key, { key, label, repos: [repo] });
  };
  for (const repo of repos) {
    switch (grouping) {
      case "age": {
        const bucket = ageBucket(repo, now);
        add(`age:${bucket.id}`, bucket.label, repo);
        break;
      }
      case "language": {
        const language = repo.primaryLanguage ?? "No language";
        add(`language:${language}`, language, repo);
        break;
      }
      case "root": {
        const root = rootForPath(repo.path, roots);
        add(`root:${root ?? ""}`, root ? baseName(root) : "Other", repo);
        break;
      }
      case "folder": {
        const parts = repo.relativePath.split(/[\\/]/);
        const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
        const root = rootForPath(repo.path, roots);
        const rootLabel = root ? baseName(root) : "";
        const label = [rootLabel, folder].filter(Boolean).join(" / ") || "Other";
        add(`folder:${root ?? ""}:${folder}`, label, repo);
        break;
      }
      case "owner": {
        const owner = repo.remote?.owner;
        const host = repo.remote?.host;
        if (!repo.remote) add("owner:", "Local only", repo);
        else if (owner) add(`owner:${host}/${owner.toLowerCase()}`, owner, repo);
        else add(`owner:${host}`, host || "Other", repo);
        break;
      }
      case "tag":
        if (repo.tags.length === 0) add("tag:", "Untagged", repo);
        for (const tag of repo.tags) add(`tag:${tag}`, tag, repo);
        break;
    }
  }
  const result = Array.from(groups.values());
  if (grouping === "age") {
    const order = AGE_BUCKETS.map((bucket) => `age:${bucket.id}`);
    result.sort((left, right) => order.indexOf(left.key) - order.indexOf(right.key));
  } else if (grouping === "owner") {
    result.sort(
      (left, right) =>
        Number(LAST_LABELS.has(left.label)) - Number(LAST_LABELS.has(right.label)) ||
        right.repos.length - left.repos.length ||
        left.label.localeCompare(right.label),
    );
  } else {
    result.sort(
      (left, right) =>
        Number(LAST_LABELS.has(left.label)) - Number(LAST_LABELS.has(right.label)) ||
        left.label.localeCompare(right.label, undefined, { sensitivity: "base" }),
    );
  }
  return result;
}

/** Rows in on-screen order, each repository once (tag groups can repeat one). */
export function visibleOrder(groups: RepoGroup[], collapsed: Set<string> = new Set()): RepoSummary[] {
  const seen = new Set<string>();
  const order: RepoSummary[] = [];
  for (const group of groups) {
    if (collapsed.has(group.key)) continue;
    for (const repo of group.repos) {
      if (!seen.has(repo.id)) {
        seen.add(repo.id);
        order.push(repo);
      }
    }
  }
  return order;
}

export interface CountedName {
  name: string;
  count: number;
  color?: string;
}

function tally(values: Iterable<string>, colors?: Map<string, string>): CountedName[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count, color: colors?.get(name) }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
}

export function languageCounts(repos: RepoSummary[]): CountedName[] {
  const colors = new Map<string, string>();
  for (const repo of repos) {
    if (repo.primaryLanguage && !colors.has(repo.primaryLanguage)) {
      const stat = repo.languages.find((language) => language.name === repo.primaryLanguage);
      colors.set(repo.primaryLanguage, stat?.color ?? "#8b949e");
    }
  }
  return tally(
    repos.flatMap((repo) => (repo.primaryLanguage ? [repo.primaryLanguage] : [])),
    colors,
  );
}

export function frameworkCounts(repos: RepoSummary[]): CountedName[] {
  return tally(repos.flatMap((repo) => repo.frameworks));
}

export function tagCounts(repos: RepoSummary[]): CountedName[] {
  return tally(repos.flatMap((repo) => repo.tags));
}

export interface LibraryStats {
  total: number;
  activeMonth: number;
  activeYear: number;
  mine: number;
  atRisk: number;
  attention: number;
  noRemote: number;
  commitsYear: number;
  /** Repositories whose history was too long to count in full. */
  partial: number;
  /** Commits per week across the library, oldest first, ending at `endWeek`. */
  weekly: number[];
  endWeek: number;
  ages: { bucket: AgeBucket; count: number }[];
  languages: CountedName[];
  frameworks: CountedName[];
}

export function libraryStats(repos: RepoSummary[], now: number): LibraryStats {
  const endWeek = weekStart(now);
  const weekly = new Array<number>(ACTIVITY_WEEKS).fill(0);
  const ageCounts = new Map<string, number>();
  let activeMonth = 0;
  let activeYear = 0;
  let mine = 0;
  let atRisk = 0;
  let attention = 0;
  let noRemote = 0;
  let partial = 0;
  for (const repo of repos) {
    if (repo.activityCutoff) partial += 1;
    const aligned = alignedActivity(repo, endWeek);
    for (let index = 0; index < ACTIVITY_WEEKS; index += 1) weekly[index] += aligned[index];
    const days = daysSinceActivity(repo, now);
    if (days <= 30) activeMonth += 1;
    if (days <= 365) activeYear += 1;
    if (repo.mine) mine += 1;
    if (isAtRisk(repo)) atRisk += 1;
    if (needsAttention(repo)) attention += 1;
    if (hasNoRemote(repo)) noRemote += 1;
    const bucket = ageBucket(repo, now);
    ageCounts.set(bucket.id, (ageCounts.get(bucket.id) ?? 0) + 1);
  }
  return {
    total: repos.length,
    activeMonth,
    activeYear,
    mine,
    atRisk,
    attention,
    noRemote,
    commitsYear: weekly.reduce((sum, value) => sum + value, 0),
    partial,
    weekly,
    endWeek,
    ages: AGE_BUCKETS.map((bucket) => ({ bucket, count: ageCounts.get(bucket.id) ?? 0 })).filter(
      (entry) => entry.bucket.id !== "never" || entry.count > 0,
    ),
    languages: languageCounts(repos),
    frameworks: frameworkCounts(repos),
  };
}

/** Repositories with commits this year, most recently active first. */
export function pulseRows(
  repos: RepoSummary[],
  now: number,
  limit: number,
): { repo: RepoSummary; weeks: number[]; total: number; uncounted: number }[] {
  const endWeek = weekStart(now);
  return repos
    .map((repo) => {
      const weeks = alignedActivity(repo, endWeek);
      return {
        repo,
        weeks,
        total: weeks.reduce((sum, value) => sum + value, 0),
        uncounted: uncountedWeeks(repo, endWeek),
      };
    })
    .filter((row) => row.total > 0)
    .sort(
      (left, right) =>
        right.repo.lastModified - left.repo.lastModified || right.total - left.total,
    )
    .slice(0, limit);
}

export function githubFullName(repo: RepoSummary): string | null {
  if (repo.github?.fullName) return repo.github.fullName;
  if (repo.remote?.owner && repo.remote.repo && repo.remote.host.toLowerCase() === "github.com") {
    return `${repo.remote.owner}/${repo.remote.repo}`;
  }
  return null;
}

export function githubUrl(repo: RepoSummary): string | null {
  if (repo.github?.htmlUrl) return repo.github.htmlUrl;
  const fullName = githubFullName(repo);
  return fullName ? `https://github.com/${fullName}` : null;
}

/** A browsable https URL for any remote (GitHub, GitLab, Bitbucket, …). */
export function remoteWebUrl(repo: RepoSummary): string | null {
  const github = githubUrl(repo);
  if (github) return github;
  const remote = repo.remote;
  if (!remote?.host || !remote.owner || !remote.repo) return null;
  return `https://${remote.host}/${remote.owner}/${remote.repo}`;
}

/**
 * Heat levels 1–4 from the quartiles of the non-zero values, so one very busy
 * repository doesn't wash every other cell out to the palest shade.
 */
export function heatThresholds(values: number[]): [number, number, number] {
  const nonzero = values.filter((value) => value > 0).sort((left, right) => left - right);
  if (nonzero.length === 0) return [1, 1, 1];
  const at = (fraction: number) => nonzero[Math.min(nonzero.length - 1, Math.floor(nonzero.length * fraction))];
  return [at(0.25), at(0.5), at(0.75)];
}

export function heatLevel(value: number, thresholds: [number, number, number]): number {
  if (value <= 0) return 0;
  if (value <= thresholds[0]) return 1;
  if (value <= thresholds[1]) return 2;
  if (value <= thresholds[2]) return 3;
  return 4;
}
