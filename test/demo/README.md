# README tour

Run `sh test/demo/render.sh` from the repository root after `bun install`. The script
uses Bun, Node.js, curl, HyperFrames and FFmpeg. It renders the four checked-in
screens into a local `tour.mp4` and replaces [the README loop](../../docs/demo.gif).
Edit the labels, cursor positions and timing in [film/index.html](film/index.html).

## Refresh the screens

Run `sh test/demo/library.sh` to clone 16 public [Epistates](https://github.com/epistates)
projects into the ignored `test/demo/repos` directory. Existing folders are left alone.
Add that directory as the only active folder in Staring. Counts and ordering change with
the repositories and your Git identity.

Capture the light interface at 1280 × 800 with comfortable rows. The original captures
use the built frontend with scanner data and a display root of `/Projects/Epistates`.
Check the screenshots for personal paths and unrelated projects before committing.

| File in `film/assets` | View |
| --- | --- |
| `start.png` | Library overview |
| `search.png` | Search for `turbo` |
| `detail.png` | Select `epistates/turboedit` |
| `history.png` | Open History |

Review the pointer positions in the rendered video after replacing a screen.
