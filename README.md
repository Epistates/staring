# Staring

A local-first desktop app for macOS, Windows and Linux that makes sense of a folder full of git
repositories.

Point Staring at the folders where you keep projects. It finds every repository inside and shows
what each one is, how active it has been, and what needs your attention: uncommitted work,
unpushed commits, stashes, branches behind their upstream, and projects that were never backed up
to a remote.

![Staring showing a library of repositories, with the README, activity and languages of the selected one](docs/screenshot.png)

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

Open a repository in your editor or terminal, show it in the file manager (Finder, File Explorer
or Files), or open its remote in the browser. Settings lists the editors and terminals installed on
this computer and accepts any other application (macOS) or command (Windows and Linux).

**Command palette.** `⌘K` jumps to any repository or runs any command.

**Git, safely.** Fetch updates behind/ahead counts without touching working trees. Pull is
fast-forward only: it never resets, rebases, merges, autostashes or pushes, and skips repositories
with uncommitted work, conflicts, a detached HEAD, diverged history or no upstream. Fetch and Pull
sit in the sidebar footer for the whole library and in each repository's header, which also says
when it was last fetched. Library-wide runs go four repositories at a time with progress and a
report you can filter and copy.

Two optional settings keep things current while the app is open. *Keep fetched* quietly fetches one
stale repository a minute, the one fetched longest ago first. *Keep synced* fast-forwards clean
branches on a schedule. Both are off by default.

**Cloning.** Type or paste one repository per line into the *Clone a repository…* field at the top
of the sidebar (`owner/repo`, GitHub page links, HTTPS or SSH URLs); the Overview has the same
field. `Return` clones everything in it; `Shift`+`Return` starts cloning and leaves the field open
for the next one. Each clone goes into its own folder with a live progress bar, waits for a running
fetch or pull instead of failing, and never overwrites an existing folder. Starred repositories
you don't have yet can be cloned from the Stars view.

**GitHub.** With a token, Staring adds descriptions, topics, star counts and licenses to local
repositories, and lists your stars with their READMEs, marking the ones you already have.
Responses are cached with ETags and used offline.

**Fast.** Repositories are analyzed in parallel. The last scan is cached, so the library appears
instantly on launch and refreshes in the background.

## Keyboard

Shortcuts are listed with macOS keys. On Windows and Linux, use `Ctrl` for `⌘`; the app shows
each shortcut in your platform's notation.

| Keys | Action |
| --- | --- |
| `⌘K` | Command palette |
| `⌘F` or `/` | Search |
| `↑` `↓` or `j` `k` | Move through the list (also while searching) |
| `Esc` | Clear the search |
| `⌘E` | Open in editor |
| `⌘T` | Open in terminal |
| `⇧⌘R` | Show in the file manager |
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

Platform prerequisites are Tauri's (<https://v2.tauri.app/start/prerequisites/>): Xcode Command
Line Tools on macOS; the MSVC build tools and WebView2 (included in Windows 11) on Windows; and
WebKitGTK 4.1 on Linux, for example on Debian or Ubuntu:

```sh
sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev
```

`bun run tauri build` produces a `.dmg` on macOS, MSI and NSIS installers on Windows, and `.deb`,
`.rpm` and AppImage packages on Linux. CI (`.github/workflows/ci.yml`) runs the checks below on
all three platforms and builds the installers on `main`.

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
- `launch.rs` opens repositories in the file manager, editors and terminals, with a catalog of
  known editors and terminals for each platform.
- `process.rs` starts helper programs without flashing console windows on Windows.
- `store.rs` persists settings, tags, the library cache and the GitHub cache in the app data
  folder, writing atomically.
- `commands.rs` exposes all of this to the frontend as Tauri commands and progress events.

Frontend (`src`):

- `App.tsx` holds view state, selection, keyboard handling and Git/GitHub operations;
  `useLibrary.ts` loads settings and repositories (cache first, then scan); `useCloneQueue.ts` and
  `clone.ts` run the clone queue; `maintenance.ts` picks what background fetching does next.
- `library.ts` defines the smart views, facets, grouping, sorting and dashboard statistics.
- `components/` has the sidebar, list, detail pane, overview, stars, palette and dialogs;
  `charts.tsx` draws the sparklines, activity chart and pulse heatmap.
- `api.ts` wraps the Tauri commands and events.
- `platform.ts` adapts shortcut notation and file manager names to the platform; `paths.ts`
  handles POSIX, drive and UNC paths.

The webview runs under a strict Content Security Policy (`src-tauri/tauri.conf.json`): only the
bundled scripts run, and README HTML is sanitized before display. The webview can read local files
only inside scanned folders.

## GitHub tokens

Create a token at <https://github.com/settings/tokens>, or use the one from the GitHub CLI
(Settings → Use GitHub CLI token). Public metadata works without a token, but the unauthenticated
rate limit is low. Stars need a token. Tokens are stored in Staring's application data folder.

## Git credentials

Fetch, pull and clone use the installed `git` (Git for Windows on Windows) and your existing SSH
agent, credential helper (such as Git Credential Manager) or `gh` setup. Staring never puts
credentials in URLs and disables terminal prompts, so configure credentials before working with
private repositories.

## License

[MIT](LICENSE). Release notes are in [CHANGELOG.md](CHANGELOG.md).
