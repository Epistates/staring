# Staring

A local-first desktop app for understanding a folder full of git repositories at a glance.

Staring scans a directory, identifies each repository, and builds a searchable index from READMEs,
manifests, languages, frameworks, git metadata, and your own tags. It can also connect to GitHub to
enrich local repositories and browse your starred repositories with cached READMEs.

## Features

- Open any folder and recursively discover git repositories.
- Remember every opened folder, then toggle one or many active folders at once.
- Remove folders individually, clear the whole list, or jump to a single folder with "Only".
- At-a-glance cards with descriptions, languages, frameworks, branches, activity, and stars.
- Ranked, case-insensitive text search across names, paths, descriptions, keywords, languages, and
  tags. Every search term must appear literally; scattered character matches are ignored.
- Filter by language and tag; group by language, source folder, folder, or tag; sort by name,
  activity, stars, or language.
- Rendered README view with GitHub-aware relative links and images.
- Lazy file tree with text previews.
- Manifest details for `package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`, `requirements.txt`,
  `composer.json`, and `Gemfile`.
- User-defined tags persisted locally and applied across whichever folders are active.
- Repository health badges for dirty, conflicted, detached, ahead, behind, and upstream-less
  checkouts, with a "Needs attention" filter for actionable issues.
- Safe Git syncing:
  - Pull the open repository or every repository in the active folders.
  - Fast-forward-only updates that never reset, rebase, merge, autostash, or push.
  - Dirty, conflicted, detached, and upstream-less repositories are skipped. Diverged or rewritten
    history fails without moving the local branch.
  - Optional "keep synced" checks every 6 hours, 12 hours, daily, or weekly while Staring is open.
  - Sequential operations with a sync report, progress, and a persistent issue banner.
- Batch cloning from a multiline paste of `owner/repository`, HTTPS, SSH, or other Git URLs.
  Clones run one at a time into new subfolders and never overwrite an existing destination.
- GitHub integration:
  - Enrich local repositories with descriptions, topics, stars, forks, and license data.
  - Browse starred repositories with cached metadata and READMEs.
  - Offline fallback to cached data, ETag/TTL caching, and explicit warnings when GitHub rate
    limits or repository permissions prevent a metadata refresh.
  - Token detection through the `gh` CLI or `GITHUB_TOKEN`.
- Keyboard navigation: `Cmd/Ctrl+O` opens a folder, `Cmd/Ctrl+K` or `/` focuses search, and arrow
  keys move through results.
- Search matches are highlighted in repository names, paths, descriptions, metadata, tags, and
  topics. Long summaries are centered around the matching text.

## Development

```sh
bun install
bun run tauri dev
```

Frontend only:

```sh
bun run dev
bun run build
```

Rust checks and tests:

```sh
cd src-tauri
cargo test
```

## Architecture

The frontend is React + TypeScript. The Rust backend owns filesystem access, git inspection, and
GitHub requests so the UI stays responsive.

- `src-tauri/src/scanner.rs` discovers repositories, detects languages, parses manifests, extracts
  README summaries and keywords, and reads git metadata.
- `src-tauri/src/github.rs` is the GitHub API client with ETag/TTL caching and offline fallback.
- `src-tauri/src/git_sync.rs` performs conservative Git pulls and batch clones through the Git CLI.
- `src-tauri/src/store.rs` persists settings, tags, and GitHub cache in the app data directory.
- `src-tauri/src/commands.rs` exposes the backend to the frontend through Tauri commands.
- `src/modes.tsx` is the mode registry. Add a new mode by defining its metadata here and rendering
  its source in `App.tsx`.
- `src/components/RepoDetail.tsx`, `RepoList.tsx`, and `Sidebar.tsx` are the main UI building blocks.

## GitHub Tokens

Create a token at <https://github.com/settings/tokens>. Public repository metadata works without a
token, but GitHub's unauthenticated rate limit is low. A token is required for starred repositories
and recommended for syncing a large local library. Tokens are stored in Staring's local application
data directory.

## Git Syncing And Cloning

Git sync uses the installed `git` executable. Staring does not embed credentials in remote URLs:
pulls and clones use your existing SSH agent, Git credential helper, or `gh` Git credential setup.
Terminal credential prompts are disabled, so configure credentials before syncing a private
repository.

"Pull all" scans the active folders and processes each discovered checkout sequentially. A
repository must have commits, a readable working tree, an attached branch, and a configured
upstream. Local changes include untracked files. The sync only accepts fast-forward updates;
it never changes remotes, pushes commits, resets branches, rebases, merges, or stashes files.
After a pull, Staring refreshes only the affected repository summaries instead of rescanning every
active folder. Use the explicit Rescan action when you want a full library refresh.

"Keep synced" runs only while Staring is open. It checks shortly after startup and then at the
configured interval, and records the last automatic run locally. If Staring was closed, the next
check runs when it opens again.

To clone, choose the download button in the sidebar, choose a destination folder, and paste one
repository per line. Existing folders and duplicate destination names in the same batch are
skipped. A batch can contain up to 200 entries.
