/**
 * Browser-preview backend. Loaded only when the app runs outside Tauri
 * (`bun run dev` in a browser), so the UI can be developed and screenshotted
 * without the Rust side. `?data=empty` shows first run; `?data=real` loads a
 * scan dump from `.dev/library.json` (git-ignored) when one exists.
 */
import { ACTIVITY_WEEKS, WEEK_SECONDS, nowSeconds, weekStart } from "./activity";
import { languageColor } from "./format";
import type {
  BranchInfo,
  CommitEntry,
  FileChange,
  FileContent,
  FileEntry,
  GitHubRepo,
  GitRepoStatus,
  GitSyncReport,
  GitSyncResult,
  ReadmeMatch,
  RepoDetails,
  RepoSummary,
  Settings,
  SettingsPatch,
} from "./types";

type Args = Record<string, unknown>;
type Handler = (payload: unknown) => void;

const listeners = new Map<string, Set<Handler>>();

export function mockListen(name: string, handler: Handler): () => void {
  const set = listeners.get(name) ?? new Set();
  set.add(handler);
  listeners.set(name, set);
  return () => set.delete(handler);
}

function emit(name: string, payload: unknown) {
  for (const handler of listeners.get(name) ?? []) handler(payload);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Deterministic PRNG so every preview shows the same library. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = [
  "aurora-cli", "ledger-sync", "pixel-forge", "tide", "quill", "nebula-ui", "harbor", "mosaic",
  "orbit-api", "lumen", "cinder", "fathom", "kestrel", "atlas-maps", "ember-notes", "prism",
  "drift", "sable", "willow", "zephyr-chat", "beacon", "cobalt-db", "meridian", "onyx",
  "ripple", "sextant", "tessellate", "umbra", "vellum", "wharf", "yarrow", "basalt", "canopy",
  "delta-sync", "estuary", "flint", "garnet", "heron", "inkwell", "juniper", "kiln", "lattice",
  "marrow", "nimbus", "ochre", "parsec", "quarry", "rookery", "solstice", "thicket", "upland",
  "vesper", "wren", "xylem", "yonder", "zenith", "loom", "spindle", "gantry", "tallow",
];

const STACKS: { language: string; others: string[]; frameworks: string[]; manifest: string }[] = [
  { language: "Rust", others: ["Shell", "TOML"], frameworks: ["Tokio", "Axum", "Serde", "Clap", "Tauri", "ratatui"], manifest: "Cargo.toml" },
  { language: "TypeScript", others: ["CSS", "HTML", "JavaScript"], frameworks: ["React", "Vite", "Hono", "Bun", "Tailwind CSS", "Zod"], manifest: "package.json" },
  { language: "Swift", others: ["Objective-C", "Shell"], frameworks: ["SwiftUI", "SwiftPM", "Xcode", "Composable Architecture", "GRDB"], manifest: "Package.swift" },
  { language: "Python", others: ["Jupyter Notebook", "Shell"], frameworks: ["FastAPI", "PyTorch", "NumPy", "pandas", "Pydantic"], manifest: "pyproject.toml" },
  { language: "Go", others: ["Makefile", "Dockerfile"], frameworks: ["Docker", "gRPC"], manifest: "go.mod" },
  { language: "JavaScript", others: ["CSS", "HTML"], frameworks: ["Express", "Webpack"], manifest: "package.json" },
  { language: "C++", others: ["CMake", "C"], frameworks: ["CMake"], manifest: "CMakeLists.txt" },
  { language: "Kotlin", others: ["Java"], frameworks: ["Gradle", "Jetpack Compose"], manifest: "build.gradle.kts" },
];

const SUMMARIES = [
  "A fast command-line tool for tidying project folders.",
  "Sync personal ledgers between devices without a server.",
  "Procedural pixel-art generator with a tiny scripting language.",
  "Tide tables and moon phases for the menu bar.",
  "Minimal Markdown editor with live preview and outline.",
  "Composable UI primitives for dashboards.",
  "Self-hosted container registry with garbage collection.",
  "Image mosaic builder using perceptual color matching.",
  "REST API for satellite pass predictions.",
  "Ambient light controller for smart bulbs.",
  "Static site generator focused on long-form writing.",
  "Depth-sounding data importer and chart renderer.",
  "Lightweight job scheduler with cron syntax and retries.",
  "Offline vector maps with on-device routing.",
  "Notes that link themselves by topic.",
  "Syntax highlighter built on tree-sitter grammars.",
  "Experiment: CRDT-based collaborative whiteboard.",
  "Terminal dashboard for system metrics.",
];

const OWNERS = ["you", "you", "you", "acme-labs", "northwind", "open-tooling", "lighthouse-dev"];
const COMMIT_MESSAGES = [
  "Fix off-by-one in pagination", "Add keyboard shortcuts for navigation", "Bump dependencies",
  "Refactor config loading", "Improve error messages on startup", "Initial commit",
  "Speed up directory walk", "Add dark mode", "Document the release process", "Handle empty input",
  "Cache parsed manifests", "Fix flaky integration test", "Support Windows paths",
  "Add CLI flag for output format", "Rename internal modules", "Update README screenshots",
];
const AUTHORS = ["You", "Sam Rivera", "Alex Chen", "Jordan Lee", "Priya Patel"];

interface MockState {
  settings: Settings;
  repos: RepoSummary[];
  stars: GitHubRepo[];
  readmes: Map<string, string>;
  real: boolean;
}

let statePromise: Promise<MockState> | null = null;

function emptySettings(): Settings {
  return {
    githubToken: null,
    recentRoots: [],
    activeRoots: [],
    lastRoot: null,
    grouping: "age",
    sort: "activity",
    keepSynced: false,
    syncIntervalHours: 6,
    lastAutoSyncAt: null,
    lastGitSyncAt: null,
    editor: null,
    terminal: null,
    density: "comfortable",
  };
}

function status(partial: Partial<GitRepoStatus> = {}): GitRepoStatus {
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
    ...partial,
  };
}

function syntheticRepos(now: number): RepoSummary[] {
  const rand = random(42);
  const pick = <T>(items: T[]) => items[Math.floor(rand() * items.length)];
  const endWeek = weekStart(now);
  const roots = ["/Users/demo/code", "/Users/demo/forks"];
  return NAMES.map((name, index) => {
    const stack = STACKS[Math.floor(Math.pow(rand(), 1.6) * STACKS.length)];
    const root = index % 5 === 4 ? roots[1] : roots[0];
    const nested = index % 9 === 3 ? `clients/${name}` : name;
    const path = `${root}/${nested}`;
    const profile = rand();
    const activity = new Array<number>(ACTIVITY_WEEKS).fill(0);
    let lastModified: number;
    if (profile < 0.3) {
      // Hot: steady recent work.
      for (let week = 20; week < ACTIVITY_WEEKS; week += 1) {
        if (rand() < 0.75) activity[week] = Math.floor(rand() * rand() * 30) + 1;
      }
      activity[ACTIVITY_WEEKS - 1] = Math.floor(rand() * 12) + 1;
      lastModified = now - Math.floor(rand() * 4 * 86400);
    } else if (profile < 0.55) {
      // Cooling: a burst some months ago.
      const peak = Math.floor(rand() * 34) + 4;
      for (let week = Math.max(0, peak - 8); week <= peak; week += 1) {
        if (rand() < 0.7) activity[week] = Math.floor(rand() * 18) + 1;
      }
      activity[peak] = Math.max(activity[peak], 3);
      lastModified = endWeek - (ACTIVITY_WEEKS - 1 - peak) * WEEK_SECONDS + Math.floor(rand() * 6 * 86400);
    } else if (profile < 0.7) {
      // Occasional touch-ups.
      for (let week = 0; week < ACTIVITY_WEEKS; week += 1) {
        if (rand() < 0.08) activity[week] = Math.floor(rand() * 4) + 1;
      }
      let last = ACTIVITY_WEEKS - 1;
      while (last >= 0 && activity[last] === 0) last -= 1;
      lastModified =
        last >= 0
          ? endWeek - (ACTIVITY_WEEKS - 1 - last) * WEEK_SECONDS + Math.floor(rand() * 6 * 86400)
          : now - Math.floor((400 + rand() * 900) * 86400);
    } else {
      // Dormant.
      lastModified = now - Math.floor((380 + rand() * 1800) * 86400);
    }
    const owner = index % 5 === 4 ? pick(OWNERS.slice(3)) : pick(OWNERS);
    const mine = owner === "you" || (rand() < 0.2 && profile < 0.55);
    const hasRemote = rand() > 0.22;
    const remote = hasRemote
      ? {
          url: `git@github.com:${owner}/${name}.git`,
          host: "github.com",
          owner,
          repo: name,
        }
      : null;
    const dirty = rand() < 0.38 && profile < 0.75;
    const gitStatus = status({
      dirty,
      changes: dirty ? Math.floor(rand() * 14) + 1 : 0,
      untracked: dirty && rand() < 0.5 ? Math.floor(rand() * 4) + 1 : 0,
      hasUpstream: hasRemote && rand() > 0.12,
      upstream: hasRemote ? "origin/main" : null,
      ahead: hasRemote && rand() < 0.14 ? Math.floor(rand() * 6) + 1 : 0,
      behind: hasRemote && rand() < 0.1 ? Math.floor(rand() * 20) + 1 : 0,
      stashes: rand() < 0.07 ? Math.floor(rand() * 3) + 1 : 0,
      detached: hasRemote && rand() < 0.03,
    });
    if (!gitStatus.hasUpstream) {
      gitStatus.upstream = null;
      gitStatus.ahead = 0;
      gitStatus.behind = 0;
    }
    const languageNames = [stack.language, ...stack.others.slice(0, Math.floor(rand() * 3))];
    let remaining = 100;
    const languages = languageNames.map((language, position) => {
      const percent = position === languageNames.length - 1 ? remaining : Math.round(remaining * (0.55 + rand() * 0.35));
      remaining -= percent;
      return { name: language, color: languageColor(language), bytes: percent * 1200, percent };
    });
    const frameworks = stack.frameworks.filter(() => rand() < 0.45).slice(0, 4);
    const tags = [
      ...(index % 9 === 3 ? ["client"] : []),
      ...(profile >= 0.4 && profile < 0.55 ? ["experiment"] : []),
      ...(index % 11 === 0 ? ["tooling"] : []),
    ];
    const summary = SUMMARIES[index % SUMMARIES.length];
    const stars = hasRemote && owner !== "you" ? Math.floor(Math.pow(rand(), 3) * 18000) : hasRemote && rand() < 0.4 ? Math.floor(rand() * 120) : null;
    return {
      id: path,
      name,
      path,
      relativePath: nested,
      description: rand() < 0.75 ? summary : null,
      summary,
      readmePath: rand() < 0.9 ? `${path}/README.md` : null,
      languages,
      primaryLanguage: stack.language,
      frameworks,
      keywords: [],
      tags,
      manifest: stack.manifest,
      remote,
      branch: gitStatus.detached ? null : rand() < 0.15 ? "develop" : "main",
      gitStatus,
      lastCommit: {
        message: pick(COMMIT_MESSAGES),
        author: mine ? "You" : pick(AUTHORS.slice(1)),
        timestamp: lastModified,
      },
      lastModified,
      stars,
      isStarred: false,
      github: null,
      activity,
      activityWeek: endWeek,
      mine,
      scannedAt: now,
    } satisfies RepoSummary;
  });
}

function syntheticStars(repos: RepoSummary[]): GitHubRepo[] {
  const rand = random(7);
  const extra = [
    ["tokio-rs", "tokio", "Rust", "A runtime for writing reliable asynchronous applications with Rust."],
    ["tauri-apps", "tauri", "Rust", "Build smaller, faster, and more secure desktop applications with a web frontend."],
    ["oven-sh", "bun", "Zig", "Incredibly fast JavaScript runtime, bundler, test runner, and package manager."],
    ["pointfreeco", "swift-composable-architecture", "Swift", "A library for building applications in a consistent and understandable way."],
    ["astral-sh", "uv", "Rust", "An extremely fast Python package and project manager."],
    ["ratatui", "ratatui", "Rust", "A Rust crate for cooking up terminal user interfaces."],
    ["vitejs", "vite", "TypeScript", "Next generation frontend tooling."],
    ["pola-rs", "polars", "Rust", "Dataframes powered by a multithreaded, vectorized query engine."],
  ] as const;
  const fromLibrary = repos
    .filter((repo) => repo.remote && repo.remote.owner !== "you")
    .slice(0, 6)
    .map((repo) => [repo.remote!.owner!, repo.name, repo.primaryLanguage ?? "Rust", repo.summary ?? ""] as const);
  return [...extra, ...fromLibrary].map(([owner, name, language, description], index) => ({
    id: 1000 + index,
    fullName: `${owner}/${name}`,
    name,
    owner,
    ownerAvatarUrl: null,
    description,
    htmlUrl: `https://github.com/${owner}/${name}`,
    cloneUrl: `https://github.com/${owner}/${name}.git`,
    language,
    topics: ["developer-tools", language.toLowerCase()].slice(0, Math.floor(rand() * 3)),
    stargazersCount: Math.floor(Math.pow(rand(), 2) * 90000) + 40,
    forksCount: Math.floor(rand() * 4000),
    openIssuesCount: Math.floor(rand() * 400),
    defaultBranch: "main",
    homepage: null,
    archived: false,
    fork: false,
    private: false,
    pushedAt: new Date(Date.now() - rand() * 90 * 86400_000).toISOString(),
    updatedAt: new Date(Date.now() - rand() * 30 * 86400_000).toISOString(),
    license: rand() < 0.7 ? "MIT" : "Apache-2.0",
  }));
}

function rootOf(repo: RepoSummary): string {
  const suffix = `/${repo.relativePath}`;
  return repo.path.endsWith(suffix) ? repo.path.slice(0, -suffix.length) : repo.path;
}

async function load(): Promise<MockState> {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get("data") ?? "auto";
  const settings = emptySettings();
  if (mode === "empty") {
    return { settings, repos: [], stars: [], readmes: new Map(), real: false };
  }
  if (mode === "real" || mode === "auto") {
    try {
      const response = await fetch("/.dev/library.json");
      if (response.ok) {
        const repos = (await response.json()) as RepoSummary[];
        const roots = Array.from(new Set(repos.map(rootOf))).sort();
        settings.recentRoots = roots;
        settings.activeRoots = roots;
        settings.lastRoot = roots[0] ?? null;
        return { settings, repos, stars: syntheticStars(repos), readmes: new Map(), real: true };
      }
    } catch {
      // Fall through to the synthetic library.
    }
  }
  const repos = syntheticRepos(nowSeconds());
  settings.recentRoots = ["/Users/demo/code", "/Users/demo/forks", "/Users/demo/archive"];
  settings.activeRoots = ["/Users/demo/code", "/Users/demo/forks"];
  settings.lastRoot = settings.activeRoots[0];
  settings.githubToken = "mock-token";
  return { settings, repos, stars: syntheticStars(repos), readmes: new Map(), real: false };
}

function state(): Promise<MockState> {
  statePromise ??= load();
  return statePromise;
}

function inRoots(repo: RepoSummary, roots: string[]): boolean {
  return roots.some((root) => repo.path === root || repo.path.startsWith(`${root}/`));
}

function readmeFor(repo: RepoSummary): string {
  return `# ${repo.name}

${repo.summary ?? "A project in your library."}

![Build](https://img.shields.io/badge/build-passing-2ea44f)

## Features

- **Fast**: built with ${repo.primaryLanguage ?? "care"}${repo.frameworks.length ? ` and ${repo.frameworks.join(", ")}` : ""}.
- **Local first**: works offline and syncs when it can.
- **Scriptable**: every action is available from the command line.

## Getting started

\`\`\`sh
git clone ${repo.remote?.url ?? `file://${repo.path}`}
cd ${repo.name}
make install
\`\`\`

See [the docs](docs/guide.md) and [CONTRIBUTING](CONTRIBUTING.md) for more, or jump to [configuration](#configuration).

## Configuration

| Option | Default | Description |
| --- | --- | --- |
| \`threads\` | \`4\` | Worker threads |
| \`cache\` | \`~/.cache/${repo.name}\` | Cache directory |

> Tip: run with \`--verbose\` to see what is happening.

## License

MIT
`;
}

function commitsFor(repo: RepoSummary): CommitEntry[] {
  const rand = random(repo.name.length * 97 + repo.lastModified);
  const result: CommitEntry[] = [];
  let timestamp = repo.lastModified;
  for (let index = 0; index < 24 && timestamp > 0; index += 1) {
    const mine = repo.mine && rand() < 0.7;
    result.push({
      id: Math.floor(rand() * 0xffffffffff).toString(16).padStart(10, "0") + "abcdef0123456789abcdef0123456789".slice(0, 30),
      summary: index === 0 && repo.lastCommit ? repo.lastCommit.message : COMMIT_MESSAGES[Math.floor(rand() * COMMIT_MESSAGES.length)],
      author: mine ? "You" : AUTHORS[1 + Math.floor(rand() * (AUTHORS.length - 1))],
      timestamp,
      mine,
    });
    timestamp -= Math.floor(rand() * rand() * 9 * 86400) + 1200;
  }
  return result;
}

function changesFor(repo: RepoSummary): FileChange[] {
  const files = ["src/main.rs", "src/lib.rs", "README.md", "src/app/view.tsx", "docs/guide.md", "Cargo.toml", "package.json", "tests/basic.rs", "scripts/release.sh", "src/config.ts", "assets/icon.png", "CHANGELOG.md", "src/net/client.rs", "src/ui/theme.css"];
  const kinds: FileChange["kind"][] = ["modified", "modified", "modified", "added", "deleted", "renamed"];
  const result: FileChange[] = [];
  for (let index = 0; index < repo.gitStatus.changes; index += 1) {
    result.push({ path: files[index % files.length], kind: kinds[index % kinds.length], staged: index % 4 === 0 });
  }
  for (let index = 0; index < repo.gitStatus.untracked; index += 1) {
    result.push({ path: `notes/draft-${index + 1}.md`, kind: "untracked", staged: false });
  }
  return result;
}

function branchesFor(repo: RepoSummary): BranchInfo[] {
  const current = repo.branch ?? "main";
  const branches: BranchInfo[] = [
    {
      name: current,
      current: !repo.gitStatus.detached,
      upstream: repo.gitStatus.upstream,
      ahead: repo.gitStatus.ahead,
      behind: repo.gitStatus.behind,
      timestamp: repo.lastModified,
    },
  ];
  if (repo.name.length % 3 === 0) {
    branches.push({ name: "feature/search", current: false, upstream: null, ahead: 0, behind: 0, timestamp: repo.lastModified - 9 * 86400 });
    branches.push({ name: "fix/windows-paths", current: false, upstream: "origin/fix/windows-paths", ahead: 2, behind: 5, timestamp: repo.lastModified - 40 * 86400 });
  }
  return branches;
}

function manifestFor(repo: RepoSummary): RepoDetails["manifestInfo"] {
  if (!repo.manifest) return null;
  const deps: Record<string, string[]> = {
    Rust: ["anyhow", "clap", "serde", "serde_json", "tokio", "tracing", "reqwest", "thiserror"],
    TypeScript: ["react", "react-dom", "vite", "typescript", "zod", "hono", "@types/node"],
    Swift: ["swift-argument-parser", "swift-collections", "GRDB.swift"],
    Python: ["fastapi", "pydantic", "numpy", "pandas", "httpx", "pytest"],
  };
  return {
    kind: repo.manifest,
    name: repo.name,
    version: "0.4.2",
    description: repo.summary,
    license: "MIT",
    keywords: ["cli", "productivity"],
    dependencies: deps[repo.primaryLanguage ?? ""] ?? ["lodash", "chalk"],
    scripts:
      repo.manifest === "package.json"
        ? [
            { name: "dev", command: "vite" },
            { name: "build", command: "tsc && vite build" },
            { name: "test", command: "bun test" },
          ]
        : [],
  };
}

function details(repo: RepoSummary, readme: string | undefined): RepoDetails {
  return {
    ...repo,
    readmeMarkdown: repo.readmePath ? (readme ?? readmeFor(repo)) : null,
    manifestInfo: manifestFor(repo),
    fileCount: 40 + repo.name.length * 13,
    recentCommits: commitsFor(repo),
    changes: changesFor(repo),
    branches: branchesFor(repo),
    remotes: repo.remote ? [{ name: "origin", url: repo.remote.url }] : [],
  };
}

function listing(path: string, repos: RepoSummary[]): FileEntry[] {
  const repo = repos.find((candidate) => path === candidate.path || path.startsWith(`${candidate.path}/`));
  if (!repo) return [];
  const relative = path.slice(repo.path.length).replace(/^\//, "");
  const entry = (name: string, isDir: boolean, size = 0): FileEntry => ({
    name,
    path: `${path}/${name}`,
    isDir,
    size,
    extension: isDir || !name.includes(".") ? null : name.split(".").pop()!,
  });
  if (relative === "") {
    return [
      entry("docs", true),
      entry("src", true),
      entry("tests", true),
      entry(".gitignore", false, 120),
      entry("CHANGELOG.md", false, 2400),
      entry("LICENSE", false, 1070),
      entry("README.md", false, 3100),
      entry(repo.manifest ?? "Makefile", false, 900),
    ];
  }
  if (relative === "src") {
    return [entry("ui", true), entry("main.rs", false, 4200), entry("config.rs", false, 1800), entry("lib.rs", false, 640)];
  }
  if (relative === "docs") return [entry("guide.md", false, 2200), entry("logo.svg", false, 900)];
  return [entry("basic.rs", false, 1200)];
}

function fileContent(path: string, repos: RepoSummary[], readmes: Map<string, string>): FileContent {
  const repo = repos.find((candidate) => path.startsWith(`${candidate.path}/`));
  const name = path.split("/").pop() ?? "";
  if (name === "logo.svg") return { path, content: "", truncated: false, isBinary: true };
  if (name.toLowerCase() === "readme.md" && repo) {
    return { path, content: readmes.get(repo.id) ?? readmeFor(repo), truncated: false, isBinary: false };
  }
  if (name.endsWith(".md")) {
    return { path, content: `# ${name.replace(/\.md$/, "")}\n\nBack to the [README](../README.md).\n\n## Steps\n\n1. Install\n2. Configure\n3. Run\n`, truncated: false, isBinary: false };
  }
  const code = `use std::path::PathBuf;

/// Loads configuration from disk, falling back to defaults.
pub fn load(path: &PathBuf) -> anyhow::Result<Config> {
    let text = std::fs::read_to_string(path)?;
    let config: Config = toml::from_str(&text)?;
    Ok(config)
}

#[derive(Debug, Default, serde::Deserialize)]
pub struct Config {
    pub threads: usize,
    pub cache: Option<PathBuf>,
}
`;
  return { path, content: code, truncated: false, isBinary: false };
}

function gitReport(operation: "pull" | "fetch", results: GitSyncResult[]): GitSyncReport {
  const count = (kind: GitSyncResult["state"]) => results.filter((result) => result.state === kind).length;
  return {
    operation,
    results,
    updated: count("updated"),
    upToDate: count("upToDate"),
    incoming: count("incoming"),
    skipped: count("skipped"),
    failed: count("failed"),
  };
}

async function runGit(operation: "pull" | "fetch", paths: string[], repos: RepoSummary[]): Promise<GitSyncReport> {
  const results: GitSyncResult[] = [];
  let done = 0;
  for (const path of paths) {
    const repo = repos.find((candidate) => candidate.path === path);
    const name = repo?.name ?? path.split("/").pop() ?? path;
    await sleep(18);
    done += 1;
    emit("git-sync-progress", { done, total: paths.length, current: name });
    if (!repo?.remote) {
      results.push({ path, name, state: "skipped", message: `${name}: no remote configured.`, from: null, to: null, status: null });
      continue;
    }
    if (operation === "pull") {
      if (repo.gitStatus.dirty) {
        results.push({ path, name, state: "skipped", message: `${name}: uncommitted local changes.`, from: null, to: null, status: repo.gitStatus });
      } else if (repo.gitStatus.behind > 0) {
        repo.gitStatus = { ...repo.gitStatus, behind: 0 };
        results.push({ path, name, state: "updated", message: `${name}: fast-forwarded successfully.`, from: "a1b2c3d", to: "e4f5a6b", status: repo.gitStatus });
      } else {
        results.push({ path, name, state: "upToDate", message: `${name}: already up to date.`, from: null, to: null, status: repo.gitStatus });
      }
    } else if (repo.gitStatus.behind > 0) {
      results.push({ path, name, state: "incoming", message: `${name}: ${repo.gitStatus.behind} new ${repo.gitStatus.behind === 1 ? "commit" : "commits"} on origin/main.`, from: null, to: null, status: repo.gitStatus });
    } else if (repo.name.length % 13 === 0) {
      results.push({ path, name, state: "failed", message: `${name}: Git authentication failed. Check the credentials for origin.`, from: null, to: null, status: null });
    } else {
      results.push({ path, name, state: "upToDate", message: `${name}: up to date with origin/main.`, from: null, to: null, status: repo.gitStatus });
    }
  }
  return gitReport(operation, results);
}

function snippet(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 70);
  const end = Math.min(text.length, index + length + 70);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/[#*`>\-|]/g, " ").replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

export async function mockInvoke(command: string, args: Args = {}): Promise<unknown> {
  const mock = await state();
  await sleep(command === "get_repo_details" ? 60 : 8);
  switch (command) {
    case "get_settings":
      return { ...mock.settings };
    case "update_settings": {
      const patch = args.patch as SettingsPatch;
      mock.settings = { ...mock.settings, ...patch };
      return { ...mock.settings };
    }
    case "set_active_roots": {
      const roots = args.roots as string[];
      mock.settings.activeRoots = roots;
      mock.settings.recentRoots = Array.from(new Set([...roots, ...mock.settings.recentRoots]));
      mock.settings.lastRoot = roots[0] ?? mock.settings.lastRoot;
      return { ...mock.settings };
    }
    case "forget_roots": {
      const roots = new Set(args.roots as string[]);
      mock.settings.activeRoots = mock.settings.activeRoots.filter((root) => !roots.has(root));
      mock.settings.recentRoots = mock.settings.recentRoots.filter((root) => !roots.has(root));
      return { ...mock.settings };
    }
    case "cached_library": {
      const roots = args.roots as string[];
      return mock.repos.filter((repo) => inRoots(repo, roots));
    }
    case "scan_roots": {
      const roots = args.roots as string[];
      const scanId = args.scanId as number;
      const found = mock.repos.filter((repo) => inRoots(repo, roots));
      for (let step = 1; step <= 6; step += 1) {
        await sleep(70);
        const count = Math.round((found.length * step) / 6);
        emit("scan-progress", { scanId, scanned: count * 3, found: count, current: found[Math.max(0, count - 1)]?.name ?? "" });
      }
      const missing = roots.filter((root) => !mock.real && !root.startsWith("/Users/demo"));
      return { repos: found, missing };
    }
    case "refresh_repos": {
      const locations = args.repos as { path: string }[];
      const paths = new Set(locations.map((location) => location.path));
      return mock.repos.filter((repo) => paths.has(repo.path));
    }
    case "get_repo_details": {
      const repo = mock.repos.find((candidate) => candidate.path === args.path);
      if (!repo) throw new Error("Repository folder no longer exists.");
      return details(repo, mock.readmes.get(repo.id));
    }
    case "search_readmes": {
      const entries = args.entries as { id: string; readmePath: string | null }[];
      const terms = String(args.query).toLowerCase().split(/\s+/).filter(Boolean);
      if (terms.length === 0) return [];
      const matches: ReadmeMatch[] = [];
      for (const entry of entries) {
        const repo = mock.repos.find((candidate) => candidate.id === entry.id);
        if (!repo || !entry.readmePath) continue;
        const text = mock.readmes.get(repo.id) ?? readmeFor(repo);
        const lower = text.toLowerCase();
        if (terms.every((term) => lower.includes(term))) {
          const index = lower.indexOf(terms[0]);
          matches.push({ id: entry.id, snippet: snippet(text, index, terms[0].length) });
        }
      }
      return matches.slice(0, 300);
    }
    case "list_directory":
      return listing(String(args.path), mock.repos);
    case "read_text_file":
      return fileContent(String(args.path), mock.repos, mock.readmes);
    case "set_repo_tags": {
      const repo = mock.repos.find((candidate) => candidate.path === args.path);
      if (repo) repo.tags = args.tags as string[];
      return Array.from(new Set(mock.repos.flatMap((candidate) => candidate.tags))).sort();
    }
    case "clear_github_cache":
      return null;
    case "detect_github_token":
      return null;
    case "detect_apps":
      return {
        editors: [
          { id: "Visual Studio Code", label: "Visual Studio Code" },
          { id: "Zed", label: "Zed" },
          { id: "Xcode", label: "Xcode" },
        ],
        terminals: [
          { id: "Terminal", label: "Terminal" },
          { id: "Ghostty", label: "Ghostty" },
        ],
      };
    case "open_path":
    case "reveal_path":
    case "open_in_editor":
    case "open_in_terminal":
      console.info(`[mock] ${command}`, args.path);
      return null;
    case "github_validate_token":
      return { login: "demo", avatarUrl: null, name: "Demo User" };
    case "github_starred":
      if (!mock.settings.githubToken) throw new Error("Add a GitHub token in Settings to see your stars.");
      return mock.stars;
    case "github_repo": {
      const fullName = `${args.owner}/${args.repo}`;
      const star = mock.stars.find((candidate) => candidate.fullName === fullName);
      if (!star) throw new Error("Repository not found.");
      return star;
    }
    case "github_readme": {
      const star = mock.stars.find((candidate) => candidate.fullName === `${args.owner}/${args.repo}`);
      return `# ${args.repo}\n\n${star?.description ?? ""}\n\n## Install\n\n\`\`\`sh\nbrew install ${args.repo}\n\`\`\`\n`;
    }
    case "github_sync": {
      const names = args.fullNames as string[];
      const result: GitHubRepo[] = [];
      let done = 0;
      for (const fullName of names) {
        await sleep(6);
        done += 1;
        emit("github-sync-progress", { done, total: names.length, current: fullName });
        const [owner, name] = fullName.split("/");
        const repo = mock.repos.find((candidate) => candidate.remote?.owner === owner && candidate.remote?.repo === name);
        result.push({
          id: done,
          fullName,
          name,
          owner,
          ownerAvatarUrl: null,
          description: repo?.summary ?? null,
          htmlUrl: `https://github.com/${fullName}`,
          cloneUrl: `https://github.com/${fullName}.git`,
          language: repo?.primaryLanguage ?? null,
          topics: [],
          stargazersCount: repo?.stars ?? 0,
          forksCount: 3,
          openIssuesCount: 2,
          defaultBranch: "main",
          homepage: null,
          archived: false,
          fork: false,
          private: owner === "you",
          pushedAt: null,
          updatedAt: null,
          license: "MIT",
        });
      }
      return { repos: result, issues: [], stopped: null };
    }
    case "pull_repository": {
      const report = await runGit("pull", [String(args.path)], mock.repos);
      return report.results[0];
    }
    case "pull_repositories":
      return runGit("pull", args.paths as string[], mock.repos);
    case "fetch_repositories":
      return runGit("fetch", args.paths as string[], mock.repos);
    case "clone_repositories": {
      const sources = args.sources as string[];
      const results = [];
      for (let index = 0; index < sources.length; index += 1) {
        emit("clone-progress", { done: index, total: sources.length, current: sources[index] });
        await sleep(300);
        const name = sources[index].split("/").pop()?.replace(/\.git$/, "") ?? null;
        results.push({ source: sources[index], name, path: `${args.root}/${name}`, state: "cloned", message: "Cloned." });
      }
      return { results, cloned: results.length, skipped: 0, failed: 0 };
    }
    default:
      throw new Error(`Mock backend has no command ${command}`);
  }
}
