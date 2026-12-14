# Changelog

All notable changes to Staring are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

The first version: a local-first desktop app for macOS, Windows and Linux that shows what is in a
folder full of git repositories.

### Added

- Scanning of the folders you choose, in parallel, with the last scan cached so the library
  appears instantly on launch and refreshes in the background.
- An Overview dashboard with library totals, a year of weekly commits across the library, a pulse
  heatmap for the most recently active repositories, and panels for activity, languages,
  frameworks and what needs attention.
- Smart views: Recently active, Yours, From others, Dormant, and the needs-attention views
  Uncommitted, Unpushed, Stashed, Behind, No remote and Not tracking. Language and tag facets
  narrow any view.
- A repository list that groups by activity, language, owner, folder, parent folder or tag, sorts
  by recent, busiest, name, stars or language, and shows status icons, a commit sparkline and the
  README summary. Search covers names, paths, descriptions, topics, frameworks, tags, owners,
  branches and README text.
- A detail pane with Overview (README with working relative links and images, plus version,
  license, activity, languages, frameworks, scripts and tags), Files, History and Dependencies.
- Fetch, and fast-forward-only Pull that never resets, rebases, merges, autostashes or pushes and
  skips repositories that are not safe to update. Both run four at a time with a report you can
  filter and copy, and each repository shows when it was last fetched.
- Optional *Keep fetched* (one stale repository a minute) and *Keep synced* (scheduled
  fast-forward pulls) while the app is open. Both are off by default.
- Cloning from a field in the sidebar or the Overview: one repository per line as `owner/repo`,
  GitHub page links, or HTTPS or SSH URLs, with live progress per clone. Existing folders are never
  overwritten.
- Optional GitHub integration with a personal access token or the GitHub CLI's token: descriptions,
  topics, star counts and licenses for local repositories, and a Stars view with READMEs that marks
  the repositories you already have. Responses are cached with ETags and used offline.
- Opening repositories in your editor, terminal, file manager or browser, with the installed
  editors and terminals detected on each platform.
- A command palette and keyboard shortcuts for navigation, search, opening and rescanning.
- A strict Content Security Policy, with README HTML sanitized before display and file access
  limited to scanned folders.
- Continuous integration that type checks, lints and tests on macOS, Windows and Linux, and builds
  the installers.

[0.1.0]: https://github.com/epistates/staring/releases/tag/v0.1.0
