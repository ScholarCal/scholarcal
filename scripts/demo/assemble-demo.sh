#!/usr/bin/env bash
# Turns the per-beat clips into the finished videos.
#
# Each clip is a 420x900 side panel recording. Here they are placed on a 1920x1080
# canvas over a soft gradient, rounded and shadowed like a product shot, with the
# caption from docs/demo/extension-video.md burned in. Captions are burned rather
# than shipped as a track because the Web Store player has no caption control and
# most people watch muted.
#
# Usage: scripts/demo/assemble-demo.sh [demo-out-dir]
set -euo pipefail

OUT="${1:-demo-out}"
WORK="$OUT/work"
W=1920
H=1080
PANEL_H=960

command -v ffmpeg >/dev/null || { echo "ffmpeg is required (brew install ffmpeg)"; exit 1; }
mkdir -p "$WORK"

# Backdrops (gradient + caption) are rendered by Chrome in make-frames.mjs: this
# ffmpeg build has no drawtext filter, and a browser gives the real typeface.
if [ ! -f "$WORK/bg-01-consent.png" ]; then
  echo "Rendering caption backdrops…"
  node "$(dirname "$0")/make-frames.mjs"
fi

# The store cut is the shortest honest telling; the long cut adds the rest.
STORE_BEATS=(01-consent 02-calendar 03-add 04-assistant 06-recorder)
LONG_BEATS=(01-consent 02-calendar 03-add 04-assistant 05-notes 06-recorder 07-background 08-canvas)

render_beat() {
  local id="$1" src="$OUT/$id.webm" dest="$WORK/$id.mp4" bg="$WORK/bg-$id.png"
  [ -f "$src" ] || { echo "  (skipping $id — no clip)"; return 1; }
  [ -f "$bg" ] || { echo "  (skipping $id — no backdrop)"; return 1; }

  # Panel video centred on its backdrop; the caption already lives in the image.
  ffmpeg -y -loglevel error \
    -loop 1 -i "$bg" \
    -i "$src" \
    -filter_complex "[1:v]scale=-2:${PANEL_H}[panel];[0:v][panel]overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuv420p[out]" \
    -map "[out]" -an -r 30 -c:v libx264 -crf 20 -preset medium "$dest"
  echo "  rendered $id"
}

concat_cut() {
  local name="$1"; shift
  local list="$WORK/$name.txt"
  : > "$list"
  for id in "$@"; do
    [ -f "$WORK/$id.mp4" ] && echo "file '$(cd "$WORK" && pwd)/$id.mp4'" >> "$list"
  done
  [ -s "$list" ] || { echo "No clips for $name"; return 1; }
  ffmpeg -y -loglevel error -f concat -safe 0 -i "$list" -c copy "$OUT/$name.mp4"
  echo "→ $OUT/$name.mp4 ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/$name.mp4" | cut -d. -f1)s)"
}

echo "Rendering beats…"
for id in "${LONG_BEATS[@]}"; do render_beat "$id" || true; done

echo "Assembling cuts…"
concat_cut scholarcal-extension-store "${STORE_BEATS[@]}" || true
concat_cut scholarcal-extension-long "${LONG_BEATS[@]}" || true

if [ -f "$OUT/scholarcal-extension-store.mp4" ]; then
  ffmpeg -y -loglevel error -ss 1 -i "$OUT/scholarcal-extension-store.mp4" -frames:v 1 "$OUT/poster.png"
  echo "→ $OUT/poster.png"
fi
