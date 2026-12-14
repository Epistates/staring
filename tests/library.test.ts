import { describe, expect, test } from "bun:test";
import { ACTIVITY_WEEKS, WEEK_SECONDS, weekStart } from "../src/activity";
import {
  EMPTY_FACETS,
  ageBucket,
  githubFullName,
  groupRepos,
  heatLevel,
  heatThresholds,
  isOffTrack,
  libraryStats,
  matchesFacets,
  pulseRows,
  remoteWebUrl,
  sortRepos,
  viewCounts,
  visibleOrder,
} from "../src/library";
import { nextToFetch } from "../src/maintenance";
import type { GitRepoStatus, RepoSummary } from "../src/types";

const DAY = 24 * 60 * 60;
// Sunday 2026-12-13 12:00 UTC.
const NOW = 1_797_163_200;

function status(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    dirty: false,
    conflicted: false,
    detached: false,
    hasUpstream: true,
    upstream: "origin/main",
    ahead: 0,
    behind: 0,
    changes: 0,
    untracked: 0,
    stashes: 0,
    ...overrides,
  };
}

function repo(name: string, overrides: Partial<RepoSummary> = {}): RepoSummary {
  const path = overrides.path ?? `/work/${name}`;
  return {
    id: path,
    name,
    path,
    relativePath: name,
    description: null,
    summary: null,
    readmePath: null,
    languages: [],
    primaryLanguage: null,
    frameworks: [],
    keywords: [],
    tags: [],
    manifest: null,
    remote: { url: `git@github.com:me/${name}.git`, host: "github.com", owner: "me", repo: name },
    branch: "main",
    gitStatus: status(),
    lastCommit: null,
    lastModified: NOW - DAY,
    stars: null,
    isStarred: false,
    github: null,
    activity: new Array(ACTIVITY_WEEKS).fill(0),
    activityWeek: weekStart(NOW),
    mine: false,
    scannedAt: NOW,
    ...overrides,
  };
}

describe("smart views", () => {
  test("count repositories by state", () => {
    const repos = [
      repo("clean"),
      repo("dirty", { gitStatus: status({ dirty: true, changes: 2 }) }),
      repo("ahead", { gitStatus: status({ ahead: 3 }) }),
      repo("local", { remote: null, gitStatus: status({ hasUpstream: false, upstream: null }) }),
      repo("old", { lastModified: NOW - 400 * DAY, mine: true }),
      repo("stash", { gitStatus: status({ stashes: 1 }) }),
    ];
    const counts = viewCounts(repos, NOW);
    expect(counts.all).toBe(6);
    expect(counts.uncommitted).toBe(1);
    expect(counts.unpushed).toBe(1);
    expect(counts.noRemote).toBe(1);
    expect(counts.dormant).toBe(1);
    expect(counts.recent).toBe(5);
    expect(counts.mine).toBe(1);
    expect(counts.stashed).toBe(1);
    // A repository without a remote is "no remote", not also "not tracking".
    expect(counts.offTrack).toBe(0);
  });

  test("off track means a remote exists but the branch tracks nothing", () => {
    expect(isOffTrack(repo("a", { gitStatus: status({ hasUpstream: false }) }))).toBe(true);
    expect(isOffTrack(repo("b", { gitStatus: status({ detached: true }) }))).toBe(true);
    expect(isOffTrack(repo("c"))).toBe(false);
  });
});

describe("facets", () => {
  test("OR within a facet, AND across facets", () => {
    const rust = repo("rust", { primaryLanguage: "Rust", tags: ["cli"] });
    const swift = repo("swift", { primaryLanguage: "Swift", tags: ["app"] });
    const facets = { ...EMPTY_FACETS, languages: ["Rust", "Swift"], tags: ["cli"] };
    expect(matchesFacets(rust, facets)).toBe(true);
    expect(matchesFacets(swift, facets)).toBe(false);
    expect(matchesFacets(swift, EMPTY_FACETS)).toBe(true);
  });
});

describe("sorting and grouping", () => {
  const recent = repo("beta", { lastModified: NOW - 2 * DAY, primaryLanguage: "Rust" });
  const older = repo("alpha", { lastModified: NOW - 60 * DAY, primaryLanguage: "Go" });
  const ancient = repo("gamma", { lastModified: NOW - 900 * DAY, primaryLanguage: "Rust" });

  test("sorts by activity and by name", () => {
    expect(sortRepos([older, ancient, recent], "activity", NOW).map((item) => item.name)).toEqual([
      "beta",
      "alpha",
      "gamma",
    ]);
    expect(sortRepos([recent, ancient, older], "name", NOW).map((item) => item.name)).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);
  });

  test("busy sorts by commits in the last twelve weeks", () => {
    const activity = new Array(ACTIVITY_WEEKS).fill(0);
    activity[ACTIVITY_WEEKS - 1] = 9;
    const busy = repo("busy", { lastModified: NOW - 5 * DAY, activity });
    expect(sortRepos([recent, busy], "busy", NOW)[0].name).toBe("busy");
  });

  test("groups by age in chronological order", () => {
    const groups = groupRepos([ancient, recent, older], "age", [], NOW);
    expect(groups.map((group) => group.label)).toEqual(["This week", "Last 3 months", "Over a year ago"]);
    expect(ageBucket(repo("none", { lastModified: 0 }), NOW).id).toBe("never");
  });

  test("groups by owner with local-only repositories last", () => {
    const local = repo("local", { remote: null });
    const theirs = repo("theirs", {
      remote: { url: "", host: "github.com", owner: "acme", repo: "theirs" },
    });
    const groups = groupRepos([local, recent, theirs, older], "owner", [], NOW);
    expect(groups.map((group) => group.label)).toEqual(["me", "acme", "Local only"]);
  });

  test("groups by parent folder relative to the root", () => {
    const nested = repo("deep", { path: "/work/clients/deep", relativePath: "clients/deep" });
    const groups = groupRepos([nested, recent], "folder", ["/work"], NOW);
    expect(groups.map((group) => group.label)).toEqual(["work", "work / clients"]);
  });

  test("visible order skips collapsed groups and repeats", () => {
    const tagged = repo("both", { tags: ["a", "b"] });
    const groups = groupRepos([tagged, recent], "tag", [], NOW);
    expect(visibleOrder(groups).map((item) => item.name)).toEqual(["both", "beta"]);
    expect(visibleOrder(groups, new Set(["tag:a"])).map((item) => item.name)).toEqual(["both", "beta"]);
    expect(visibleOrder(groups, new Set(["tag:a", "tag:b"])).map((item) => item.name)).toEqual(["beta"]);
  });
});

describe("library stats", () => {
  test("sums weekly activity and counts partial histories", () => {
    const activity = new Array(ACTIVITY_WEEKS).fill(0);
    activity[ACTIVITY_WEEKS - 1] = 4;
    activity[ACTIVITY_WEEKS - 3] = 2;
    const stats = libraryStats(
      [repo("a", { activity }), repo("b", { activity, activityCutoff: NOW - 30 * DAY })],
      NOW,
    );
    expect(stats.commitsYear).toBe(12);
    expect(stats.weekly[ACTIVITY_WEEKS - 1]).toBe(8);
    expect(stats.partial).toBe(1);
    expect(stats.activeMonth).toBe(2);
  });

  test("pulse rows report weeks that were never counted", () => {
    const activity = new Array(ACTIVITY_WEEKS).fill(1);
    const cutoff = weekStart(NOW) - 10 * WEEK_SECONDS + DAY;
    const [row] = pulseRows([repo("a", { activity, activityCutoff: cutoff })], NOW, 5);
    expect(row.uncounted).toBe(ACTIVITY_WEEKS - 11);
    expect(row.total).toBe(ACTIVITY_WEEKS);
  });

  test("heat levels use quartiles so outliers do not flatten the rest", () => {
    const thresholds = heatThresholds([0, 1, 2, 3, 4, 5, 6, 7, 5000]);
    expect(heatLevel(0, thresholds)).toBe(0);
    expect(heatLevel(1, thresholds)).toBe(1);
    expect(heatLevel(4, thresholds)).toBe(2);
    expect(heatLevel(6, thresholds)).toBe(3);
    expect(heatLevel(5000, thresholds)).toBe(4);
  });
});

describe("remote links", () => {
  test("derive GitHub names and web URLs", () => {
    expect(githubFullName(repo("tool"))).toBe("me/tool");
    expect(remoteWebUrl(repo("tool"))).toBe("https://github.com/me/tool");
    const gitlab = repo("lab", {
      remote: { url: "git@gitlab.com:team/lab.git", host: "gitlab.com", owner: "team", repo: "lab" },
    });
    expect(githubFullName(gitlab)).toBeNull();
    expect(remoteWebUrl(gitlab)).toBe("https://gitlab.com/team/lab");
    expect(remoteWebUrl(repo("none", { remote: null }))).toBeNull();
  });
});

describe("background fetching", () => {
  const HOUR = 3600;
  test("picks the stalest repository with a remote, never-fetched first", () => {
    const repos = [
      repo("recent", { gitStatus: status({ lastFetchedAt: NOW - HOUR }) }),
      repo("old", { gitStatus: status({ lastFetchedAt: NOW - 3 * DAY }) }),
      repo("older", { gitStatus: status({ lastFetchedAt: NOW - 5 * DAY }) }),
      repo("local", { remote: null, gitStatus: status({ lastFetchedAt: null }) }),
    ];
    expect(nextToFetch(repos, NOW, new Map())?.name).toBe("older");
    expect(nextToFetch([...repos, repo("never")], NOW, new Map())?.name).toBe("never");
  });

  test("skips repositories tried recently and stops when everything is fresh", () => {
    const repos = [
      repo("a", { gitStatus: status({ lastFetchedAt: NOW - 2 * DAY }) }),
      repo("b", { gitStatus: status({ lastFetchedAt: NOW - DAY }) }),
    ];
    expect(nextToFetch(repos, NOW, new Map([["/work/a", NOW - 60]]))?.name).toBe("b");
    const fresh = [repo("c", { gitStatus: status({ lastFetchedAt: NOW - HOUR }) })];
    expect(nextToFetch(fresh, NOW, new Map())).toBeNull();
  });
});
