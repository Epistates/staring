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
import { cloneInput, cloneName, cloneSources, isPending } from "../src/clone";
import { resultDetail } from "../src/components/SyncReportDialog";
import { withoutLeadingTitle } from "../src/markdown";
import {
  baseName,
  dirName,
  displayPath,
  isWithinRoot,
  joinPath,
  relativeTo,
  resolveRelative,
  rootForPath,
} from "../src/paths";
import { detectPlatform, formatShortcut, revealLabel, withShortcut } from "../src/platform";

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

  test("handles Windows drive and UNC paths", () => {
    expect(isWithinRoot("C:\\work\\app", "C:\\work")).toBe(true);
    expect(isWithinRoot("c:\\Work\\app", "C:\\work")).toBe(true);
    expect(isWithinRoot("C:\\workshop\\app", "C:\\work")).toBe(false);
    expect(isWithinRoot("D:\\app", "C:\\")).toBe(false);
    expect(isWithinRoot("C:\\app", "C:\\")).toBe(true);
    expect(rootForPath("C:\\work\\clients\\app", ["C:\\work", "C:\\work\\clients"])).toBe("C:\\work\\clients");
    expect(baseName("C:\\work\\app")).toBe("app");
    expect(dirName("C:\\work\\app\\README.md")).toBe("C:\\work\\app");
    expect(dirName("C:\\README.md")).toBe("C:\\");
    expect(dirName("\\\\server\\share\\app\\README.md")).toBe("\\\\server\\share\\app");
    expect(displayPath("C:\\Users\\someone\\work\\app")).toBe("~\\work\\app");
    expect(displayPath("D:\\work\\app")).toBe("D:\\work\\app");
    expect(displayPath("/home/someone/work")).toBe("~/work");
  });

  test("resolves README references on Windows without losing the drive", () => {
    expect(resolveRelative("C:\\work\\app", "docs/guide.md")).toBe("C:\\work\\app\\docs\\guide.md");
    expect(resolveRelative("C:\\work\\app\\docs", "../img/a.png")).toBe("C:\\work\\app\\img\\a.png");
    expect(resolveRelative("C:\\a", "../../../etc")).toBe("C:\\etc");
    expect(resolveRelative("\\\\server\\share\\app", "../../x.png")).toBe("\\\\server\\share\\x.png");
  });

  test("joins and relativizes Git paths", () => {
    expect(joinPath("/work/app", "src/main.rs")).toBe("/work/app/src/main.rs");
    expect(joinPath("/work/app/", "src/main.rs")).toBe("/work/app/src/main.rs");
    expect(joinPath("C:\\work\\app", "src/main.rs")).toBe("C:\\work\\app\\src\\main.rs");
    expect(relativeTo("/work/app/src/main.rs", "/work/app")).toBe("src/main.rs");
    expect(relativeTo("C:\\work\\app\\src\\main.rs", "C:\\work\\app")).toBe("src/main.rs");
    expect(relativeTo("/elsewhere/a", "/work")).toBeNull();
    expect(relativeTo("/work/app", "/work/app")).toBe("");
  });
});

describe("platform", () => {
  test("detects the platform from the webview user agent", () => {
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toBe("macos");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0")).toBe("windows");
    expect(detectPlatform("Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15")).toBe("linux");
  });

  test("formats shortcuts for each platform", () => {
    expect(formatShortcut("⇧⌘R", "macos")).toBe("⇧⌘R");
    expect(formatShortcut("⇧⌘R", "windows")).toBe("Ctrl+Shift+R");
    expect(formatShortcut("⌘K", "linux")).toBe("Ctrl+K");
    expect(formatShortcut("⌘,", "linux")).toBe("Ctrl+,");
    expect(formatShortcut("/", "windows")).toBe("/");
    expect(withShortcut("Settings", "⌘,", "windows")).toBe("Settings (Ctrl+,)");
  });

  test("names the file manager", () => {
    expect(revealLabel("macos")).toBe("Reveal in Finder");
    expect(revealLabel("windows")).toBe("Show in File Explorer");
    expect(revealLabel("linux")).toBe("Show in Files");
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

describe("clone sources", () => {
  test("keeps search terms and ambiguous paths searchable", () => {
    for (const text of ["", "readme", "a b/c", "../repo", "a/..", "src/lib/main", "owner/"]) {
      expect(cloneInput(text)).toBe("search");
    }
    expect(cloneInput("  owner/repo.git\r\n")).toBe("shorthand");
    expect(cloneInput("src/lib")).toBe("shorthand");
  });

  test("recognizes repository links, SSH remotes and multi-line pastes", () => {
    for (const text of [
      "github.com/owner/repo/tree/main",
      "https://example.org/project.git",
      "ssh://git@host:2222/group/repo",
      "git@host:owner/repo.git",
      "one/repo\r\n\r\ntwo/other",
    ]) expect(cloneInput(text)).toBe("clone");
  });

  test("splits typed and pasted lines", () => {
    expect(cloneSources("  openai/codex \n\r\n\nhttps://github.com/a/b.git\n")).toEqual([
      "openai/codex",
      "https://github.com/a/b.git",
    ]);
  });

  test("names repositories from shorthand, links and URLs", () => {
    expect(cloneName("openai/codex")).toBe("codex");
    expect(cloneName("https://github.com/openai/codex.git")).toBe("codex");
    expect(cloneName("git@github.com:openai/codex.git")).toBe("codex");
    expect(cloneName("https://github.com/openai/codex/tree/main/docs")).toBe("codex");
    expect(cloneName("github.com/openai/codex")).toBe("codex");
    expect(cloneName("ssh://git@gitlab.com/group/sub/project.git")).toBe("project");
  });

  test("treats a source already waiting in the same folder as pending", () => {
    const job = {
      id: "1",
      source: "openai/codex",
      root: "/work",
      name: "codex",
      state: "queued" as const,
      fraction: null,
      phase: null,
      message: null,
      path: null,
    };
    expect(isPending([job], "/work", "OpenAI/Codex ")).toBe(true);
    expect(isPending([job], "/elsewhere", "openai/codex")).toBe(false);
    expect(isPending([{ ...job, state: "cloned" }], "/work", "openai/codex")).toBe(false);
  });
});
