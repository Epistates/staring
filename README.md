# Staring

**A local-first desktop app for managing Git repositories on macOS, Windows, and Linux.**

Add your projects folder to see which repositories changed recently, where you left work
uncommitted, and which branches have commits you haven’t pushed. Search across projects,
read their history, and open the right checkout in your editor.

[Download Staring](https://github.com/epistates/staring/releases) · [Build from source](#development) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="test/demo/film/assets/start.png">
  <img src="docs/demo.gif" alt="Staring shows a year of activity across 16 public Epistates repositories, filters them by turbo, and opens turboedit’s overview and commit history.">
</picture>

[View a still image](test/demo/film/assets/detail.png) · [Explore the demo library](test/demo/README.md)

## Install

Choose a package from [GitHub Releases](https://github.com/epistates/staring/releases).
If there isn’t a published build yet, follow the [development instructions](#development).

| Platform | Package |
| --- | --- |
| macOS · Apple silicon and Intel | Universal disk image (`.dmg`) |
| Windows · x64 | MSI or NSIS installer (`.exe`) |
| Linux · x86-64 | AppImage, Debian (`.deb`), or RPM |

Install Git for cloning, fetching, and pulling. These operations use your existing Git
credentials and run without terminal prompts. Configure access to private remotes in Git first.

## Explore your library

1. **Add a folder.** Staring discovers repositories inside it and caches the scan locally.
   Open **Overview** to see a year of commits, a heatmap by project, and a breakdown by language.
2. **Find unfinished work.** Select **Unpushed**, **Uncommitted**, **Stashed**, **Behind**,
   **No remote**, or **Not tracking**. Narrow the results by language or tag.
3. **Find a project.** Press `/` and type a name, owner, branch, framework, or phrase from
   a README. README matches include the surrounding passage. Search for `owner/repo` even
   when the local folder has a different name.
4. **Inspect a checkout.** Read the README, preview files, compare branches with their
   upstreams, or filter dependencies. Double-click a repository to open it in your editor.

### Clone from the search bar

Paste a Git URL, a GitHub page link, or multiple URLs on separate lines. Review the destination
and press `Return`. Use `Shift+Return` to keep the bar ready for another clone. A single
`owner/repo` also searches your library, so choose **Clone** to start downloading it.

### Keep repositories current

**Fetch** refreshes remote references and ahead/behind counts. **Pull** only fast-forwards
the current branch. It skips tracked changes, conflicts, detached branches, diverged history,
and branches without an upstream. Untracked files alone don’t prevent a pull. Git stops if
the update would overwrite one.

Run either operation on a single repository or across the library. Library runs process up
to four repositories at once and produce a filterable report. **Keep fetched** and **Keep
synced** are optional background settings. Both start off.

### Connect GitHub (optional)

Local scanning and search work without a GitHub account. Connecting GitHub adds your starred
repositories and raises the request limit for descriptions, topics, licenses, and star counts.
Staring caches responses for offline use.

Choose **Settings → Use GitHub CLI token** or enter a [GitHub token](https://github.com/settings/tokens).
Staring saves the token in its application data folder.

## Keyboard shortcuts

Use `Ctrl` in place of `⌘` on Windows and Linux.

| Keys | Action |
| --- | --- |
| `⌘K` | Jump to a repository or run a command |
| `⌘F` or `/` | Search the current view |
| `↑` / `↓` or `j` / `k` | Move through the list |
| `Esc` | Clear search |
| `⌘1`–`⌘4` | Switch between Overview, Files, History, and Dependencies |
| `⌘E` / `⌘T` | Open in your editor or terminal |
| `⇧⌘R` | Reveal in the file manager |
| `⌘O` / `⌘R` | Add a folder or rescan all folders |
| `⌘,` | Open Settings |

## Development

Install [Bun](https://bun.sh/), [Rust](https://rustup.rs/), and the
[Tauri prerequisites for your platform](https://v2.tauri.app/start/prerequisites/).
From the repository root, run

```sh
bun install --frozen-lockfile
bun run tauri dev
```

Build local installers with `bun run tauri build`. Packages appear under
`src-tauri/target/release/bundle/`. See [Architecture](docs/architecture.md) for a guide
to the React frontend and Rust backend.

### Checks

```sh
bun run build
bun run test
cd src-tauri
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked
```

### Releases

[CI](.github/workflows/ci.yml) checks all three platforms and uploads installers on
`main`. To prepare a release, align the versions in `package.json`, `src-tauri/Cargo.toml`,
and `src-tauri/tauri.conf.json`, refresh the lockfiles, and update the changelog.
Push the matching tag (for example, `v0.1.0`). Once every platform succeeds, CI creates
a draft with six packages and `SHA256SUMS`. Review the assets and notes before publishing.
The workflow does not sign or notarize the packages.

## License

[MIT](LICENSE)
