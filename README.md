# Staring

A local-first macOS app for making sense of a folder full of git repositories.

Point Staring at the folders where you keep projects. It finds every repository inside and shows
what each one is, how active it has been, and what needs your attention: uncommitted work,
unpushed commits, stashes, branches behind their upstream, and projects that were never backed up
to a remote.

## Features

**Overview.** A dashboard for the whole library: how many repositories you have, how many moved
this month, which are yours, and what's at risk. A year-long pulse shows commits per week across
the library and, as a heatmap, for the most recently active repositories. Panels break the library
down by last activity, language and framework, and list what needs attention, each linking
straight to the repositories involved.

**Smart views.** The sidebar sorts the library into views that answer common questions:

- *Recently active*, *Yours* (history includes commits by your Git identity), *From others* and
  *Dormant* (no commits in over a year).
- *Needs attention*: *Uncommitted*, *Unpushed*, *Stashed*, *Behind*, *No remote* and
  *Not tracking* (a remote exists but the branch tracks nothing, or HEAD is detached).

Language and tag facets narrow any view. Facets combine with OR inside a facet and AND across
facets.

**The list.** Group by last activity, language, owner, folder, parent folder or tag; sort by most
recent, busiest (commits in the last 12 weeks), name, stars or language. Each row shows status
icons, a one-year commit sparkline and the README summary. Comfortable and compact densities.
Search ranks names, paths, descriptions, topics, frameworks, tags, owners and branches, and also
searches README text, listing README-only matches with the matching passage.

**The detail pane.**

- *Overview*: the README with working relative links and images, plus cards for version, license,
  stars, a year of weekly activity, languages, frameworks, package scripts and your tags.
- *Files*: a lazy file tree with previews of text, Markdown and images.
- *History*: the working tree's changes, recent commits (yours highlighted), local branches with
  ahead/behind counts, and remotes.
- *Dependencies*: manifest details and dependency lists.

Open a repository in your editor or terminal (both configurable), reveal it in Finder, or open its
remote in the browser.

**Command palette.** `⌘K` jumps to any repository or runs any command.

**Git, safely.** Fetch updates behind/ahead counts without touching working trees. Pull is
fast-forward only: it never resets, rebases, merges, autostashes or pushes, and skips repositories
with uncommitted work, conflicts, a detached HEAD, diverged history or no upstream. Both run on
four repositories at a time with progress and a report you can filter and copy. *Keep synced*
pulls on a schedule while the app is open.

**Cloning.** Paste one repository per line (`owner/repo`, GitHub page links, HTTPS or SSH URLs)
and Staring clones each into its own folder. Existing folders are never overwritten. Starred
repositories you don't have yet can be cloned from the Stars view.

**GitHub.** With a token, Staring adds descriptions, topics, star counts and licenses to local
repositories, and lists your stars with their READMEs, marking the ones you already have.
Responses are cached with ETags and used offline.

**Fast.** Repositories are analyzed in parallel. The last scan is cached, so the library appears
instantly on launch and refreshes in the background.

## Keyboard

| Keys | Action |
| --- | --- |
| `⌘K` | Command palette |
| `⌘F` or `/` | Search |
| `↑` `↓` or `j` `k` | Move through the list (also while searching) |
| `Esc` | Clear the search |
| `⌘E` | Open in editor |
| `⌘T` | Open in terminal |
| `⇧⌘R` | Reveal in Finder |
| `⌘1`–`⌘4` | Overview, Files, History, Dependencies tabs |
| `⌘O` | Add a folder |
| `⌘R` | Rescan all folders |
| `⌘,` | Settings |

Double-click a repository to open it in your editor; right-click for more actions.

## Development

```sh
bun install
bun run tauri dev
```

Frontend only, in a browser with sample data:

```sh
bun run dev        # http://localhost:1420
```

Outside Tauri the app loads `src/mock.ts`, a sample backend. Add `?data=empty` to see the first
run. To preview with a real library, dump a scan and put it at `.dev/library.json` (git-ignored):

```sh
cd src-tauri
STARING_TEST_SCAN_DIR=~/code STARING_TEST_SCAN_OUTPUT=../.dev/library.json \
  cargo test scans_real_directory -- --nocapture
```

Checks:

```sh
bun run build      # type check and bundle
bun run test       # frontend unit tests
cd src-tauri && cargo clippy --all-targets && cargo test
```

## Architecture

React and TypeScript in front; Rust owns the filesystem, Git and network so the UI stays
responsive.

Backend (`src-tauri/src`):

- `scanner.rs` discovers repositories (in parallel), detects languages, parses manifests
  (`package.json`, `Cargo.toml` including workspaces, `pyproject.toml`, `go.mod`, `Package.swift`,
  and more), and extracts README summaries and keywords.
- `git_info.rs` reads Git state: status counts, stashes, weekly activity, your authorship, recent
  commits, working tree changes, branches and remotes.
- `git_sync.rs` runs fetches, fast-forward pulls and clones through the `git` CLI.
- `github.rs` is the GitHub client with ETag/TTL caching and offline fallback.
- `readme_index.rs` keeps README text in memory for full-text search.
- `launch.rs` opens repositories in Finder, editors and terminals.
- `store.rs` persists settings, tags, the library cache and the GitHub cache in the app data
  folder, writing atomically.
- `commands.rs` exposes all of this to the frontend as Tauri commands and progress events.

Frontend (`src`):

- `App.tsx` holds view state, selection, keyboard handling and Git/GitHub operations;
  `useLibrary.ts` loads settings and repositories (cache first, then scan).
- `library.ts` defines the smart views, facets, grouping, sorting and dashboard statistics.
- `components/` has the sidebar, list, detail pane, overview, stars, palette and dialogs;
  `charts.tsx` draws the sparklines, activity chart and pulse heatmap.
- `api.ts` wraps the Tauri commands; `mock.ts` stands in for them in a browser.

## GitHub tokens

Create a token at <https://github.com/settings/tokens>, or use the one from the GitHub CLI
(Settings → Use GitHub CLI token). Public metadata works without a token, but the unauthenticated
rate limit is low. Stars need a token. Tokens are stored in Staring's application data folder.

## Git credentials

Fetch, pull and clone use the installed `git` and your existing SSH agent, credential helper or
`gh` setup. Staring never puts credentials in URLs and disables terminal prompts, so configure
credentials before working with private repositories.
