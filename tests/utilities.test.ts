import { describe, expect, test } from "bun:test";
import {
  ACTIVITY_WEEKS,
  WEEK_SECONDS,
  alignedActivity,
  foldActivity,
  recentCommits,
  uncountedWeeks,
  weekStart,
} from "../src/activity";
import { resultDetail } from "../src/components/SyncReportDialog";
import { withoutLeadingTitle } from "../src/markdown";
import { baseName, dirName, displayPath, isWithinRoot, resolveRelative, rootForPath } from "../src/paths";

// Sunday 2026-12-13 12:00 UTC; its week starts Monday 2026-12-07 (matches the Rust tests).
const NOW = 1_797_163_200;
const END = weekStart(NOW);

describe("activity", () => {
  test("weeks start on Monday UTC", () => {
    expect(END).toBe(1_796_601_600);
    expect(new Date(END * 1000).getUTCDay()).toBe(1);
    expect(weekStart(END)).toBe(END);
  });

  test("re-aligns an older scan so the last entry is this week", () => {
    const activity = new Array(ACTIVITY_WEEKS).fill(0);
    activity[ACTIVITY_WEEKS - 1] = 5;
    const aligned = alignedActivity({ activity, activityWeek: END - 2 * WEEK_SECONDS }, END);
    expect(aligned[ACTIVITY_WEEKS - 3]).toBe(5);
    expect(aligned[ACTIVITY_WEEKS - 1]).toBe(0);
    expect(alignedActivity({ activity: [], activityWeek: 0 }, END)).toEqual(new Array(ACTIVITY_WEEKS).fill(0));
  });

  test("counts recent commits and folds weeks", () => {
    const activity = Array.from({ length: ACTIVITY_WEEKS }, (_, index) => index);
    expect(recentCommits({ activity, activityWeek: END }, END, 2)).toBe(51 + 50);
    const folded = foldActivity(activity, 26);
    expect(folded).toHaveLength(26);
    expect(folded[25]).toBe(50 + 51);
    expect(folded.reduce((sum, value) => sum + value, 0)).toBe(activity.reduce((sum, value) => sum + value, 0));
  });

  test("uncounted weeks start before the cutoff week", () => {
    expect(uncountedWeeks({}, END)).toBe(0);
    expect(uncountedWeeks({ activityCutoff: END + 3600 }, END)).toBe(ACTIVITY_WEEKS - 1);
    expect(uncountedWeeks({ activityCutoff: END - 100 * WEEK_SECONDS }, END)).toBe(0);
  });
});

describe("paths", () => {
  test("respects folder boundaries", () => {
    expect(isWithinRoot("/work/app", "/work")).toBe(true);
    expect(isWithinRoot("/work/app", "/work/")).toBe(true);
    expect(isWithinRoot("/workshop/app", "/work")).toBe(false);
    expect(rootForPath("/work/clients/app", ["/work", "/work/clients"])).toBe("/work/clients");
    expect(rootForPath("/elsewhere/app", ["/work"])).toBeNull();
  });

  test("names, parents and display", () => {
    expect(baseName("/work/app/")).toBe("app");
    expect(dirName("/work/app/README.md")).toBe("/work/app");
    expect(dirName("/README.md")).toBe("/");
    expect(displayPath("/Users/someone/work/app")).toBe("~/work/app");
    expect(displayPath("/opt/app")).toBe("/opt/app");
  });

  test("resolves README-relative references", () => {
    expect(resolveRelative("/work/app", "docs/guide.md")).toBe("/work/app/docs/guide.md");
    expect(resolveRelative("/work/app/docs", "../README.md#usage")).toBe("/work/app/README.md");
    expect(resolveRelative("/work/app", "./img/My%20Shot.png?raw=1")).toBe("/work/app/img/My Shot.png");
    expect(resolveRelative("/a", "../../../etc")).toBe("/etc");
  });
});

describe("README titles", () => {
  test("drops a leading title that repeats the repository name", () => {
    expect(withoutLeadingTitle("# my-tool\n\nDoes things.", "my-tool")).toBe("\nDoes things.");
    expect(withoutLeadingTitle("My Tool\n=======\nBody", "my-tool")).toBe("Body");
    expect(withoutLeadingTitle('<h1 align="center">My <b>Tool</b></h1>\nBody', "mytool")).toBe("Body");
    expect(withoutLeadingTitle("# `my_tool` #\nBody", "my-tool")).toBe("Body");
  });

  test("keeps titles that say something else", () => {
    const markdown = "# A faster way to ship\n\nBody";
    expect(withoutLeadingTitle(markdown, "my-tool")).toBe(markdown);
    expect(withoutLeadingTitle("Intro paragraph.\n\n# my-tool", "my-tool")).toBe("Intro paragraph.\n\n# my-tool");
  });
});

describe("resultDetail", () => {
  const base = { path: "/code/tallow", name: "tallow", from: null, to: null, status: null };

  test("drops the repository name the row already shows", () => {
    expect(resultDetail({ ...base, state: "upToDate", message: "tallow: up to date with origin/main." })).toBe(
      "Up to date with origin/main.",
    );
    expect(resultDetail({ ...base, state: "failed", message: "tallow: Git authentication failed. Check origin." })).toBe(
      "Git authentication failed. Check origin.",
    );
  });

  test("keeps messages that do not start with the name", () => {
    expect(resultDetail({ ...base, state: "skipped", message: "Another repository uses this folder." })).toBe(
      "Another repository uses this folder.",
    );
    expect(resultDetail({ ...base, state: "skipped", message: "tallowed: something" })).toBe("Tallowed: something");
  });
});
