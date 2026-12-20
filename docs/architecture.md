# Architecture

React and TypeScript render the interface. Rust handles the filesystem, Git and network requests.

## Backend (`src-tauri/src`)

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

## Frontend (`src`)

- `App.tsx` holds view state, selection, keyboard handling and Git/GitHub operations.
  `useLibrary.ts` loads settings and repositories (cache first, then scan). `useCloneQueue.ts` and
  `clone.ts` run the clone queue. `maintenance.ts` picks what background fetching does next.
- `library.ts` defines the smart views, facets, grouping, sorting and dashboard statistics.
- `components/` has the sidebar, list, detail pane, overview, stars, palette and dialogs.
  `charts.tsx` draws the sparklines, activity chart and pulse heatmap.
- `api.ts` wraps the Tauri commands and events.
- `platform.ts` adapts shortcut notation and file manager names to the platform. `paths.ts`
  handles POSIX, drive and UNC paths.

The webview uses a strict Content Security Policy (`src-tauri/tauri.conf.json`). Only the
bundled scripts run, and README HTML is sanitized before display. The webview can read local files
only inside scanned folders.
