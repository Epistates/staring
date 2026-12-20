#!/bin/sh
set -eu
cd "$(dirname "$0")"
cp ../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2 film/assets/title.woff2
curl -fsSL https://cdn.jsdelivr.net/npm/gsap@3.15.1/dist/gsap.min.js -o film/assets/gsap.min.js
bunx hyperframes@0.10.46 render film --fps 24 --output tour.mp4
ffmpeg -y -i tour.mp4 -filter_complex \
  'fps=12,scale=1040:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none:diff_mode=rectangle' \
  -loop 0 ../../docs/demo.gif
