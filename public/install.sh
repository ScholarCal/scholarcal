#!/bin/sh
# ScholarCal desktop installer / updater (DSK-006).
#
#   curl -fsSL https://scholarcal.com/install.sh | sh
#
# macOS: downloads the latest ScholarCal disk image for this Mac (Apple Silicon
# or Intel), verifies its sha512 against the release manifest (latest-mac.yml),
# quits a running ScholarCal (its companion first, so a recording is saved),
# installs ScholarCal.app into /Applications (or ~/Applications when
# /Applications is not writable) and relaunches it. Running it again updates.
# Linux: installs the .deb (apt systems) or AppImage from /downloads, checked
# against SHA256SUMS, as before.
#
# Environment: SCHOLARCAL_URL (default https://scholarcal.com),
#              SCHOLARCAL_DEST (default /Applications/ScholarCal.app),
#              SCHOLARCAL_NO_LAUNCH=1 to skip relaunching.
# UI and web changes never need this: the app loads scholarcal.com.
set -eu

SERVER="${SCHOLARCAL_URL:-https://scholarcal.com}"
FEED="$SERVER/api/desktop/feed"

say() { printf '%s\n' "$*"; }
die() { printf 'scholarcal install: %s\n' "$*" >&2; exit 1; }

# Prints "<file> <sha512>" for the dmg matching $1 (arm64 | x64) from a
# latest-mac.yml on stdin, falling back to a universal build.
pick_asset() {
  awk -v want="$1" '
    function clean(v) { gsub(/["\047]/, "", v); return v }
    /^[[:space:]]*-[[:space:]]+url:/ { url = clean($NF); next }
    /^[[:space:]]+sha512:/ { if (url != "") { n++; urls[n] = url; shas[n] = clean($NF); url = "" }; next }
    END {
      for (i = 1; i <= n; i++) if (urls[i] ~ ("-" want "\\.dmg$")) { print urls[i], shas[i]; exit 0 }
      for (i = 1; i <= n; i++) if (urls[i] ~ /-universal\.dmg$/) { print urls[i], shas[i]; exit 0 }
      exit 1
    }'
}

manifest_version() {
  awk '/^version:/ { v = $2; gsub(/["\047]/, "", v); print v; exit }'
}

# base64 sha512 of a file, the encoding electron-builder writes.
sha512_b64() {
  openssl dgst -sha512 -binary "$1" | base64 | tr -d '\n'
}

mac_arch() {
  case "$(uname -m)" in
    arm64|aarch64) echo arm64 ;;
    *)
      # Rosetta shells report x86_64 on Apple Silicon.
      if [ "$(sysctl -in hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then echo arm64; else echo x64; fi ;;
  esac
}

running() { pgrep -f "$1" >/dev/null 2>&1; }

wait_gone() { # pattern, seconds
  waited=0
  while running "$1"; do
    waited=$((waited + 1))
    [ "$waited" -gt "$2" ] && return 1
    sleep 1
  done
  return 0
}

# Companions in 1.0.0 and 1.0.1 predate { quitForUpdate } (they would only open their window).
supports_quit_for_update() {
  case "$1" in ''|1.0.0|1.0.1) return 1 ;; *) return 0 ;; esac
}

quit_scholarcal() {
  exe="$1/Contents/MacOS/ScholarCal"
  companion='ScholarCal.app/Contents/MacOS/ScholarCal --scholarcal-companion'
  if running "$companion"; then
    installed="$(defaults read "$1/Contents/Info" CFBundleShortVersionString 2>/dev/null || true)"
    if [ -x "$exe" ] && supports_quit_for_update "$installed"; then
      say "Asking the companion to finish any recording and quit..."
      printf '{"quitForUpdate":true,"issuedAt":%s000}\n' "$(date +%s)" | "$exe" --scholarcal-companion >/dev/null 2>&1 &
    else
      say "The running companion is too old to quit on request. Stop any recording, then choose"
      say "\"Quit companion\" from its menu-bar robot. Waiting for it to close..."
    fi
    wait_gone "$companion" 600 || die "the companion is still running (saving a recording?). Try again when it is done."
  fi
  if running 'ScholarCal.app/Contents/MacOS/ScholarCal'; then
    say "Quitting ScholarCal..."
    osascript -e 'tell application id "com.scholarcal.app" to quit' >/dev/null 2>&1 || true
    wait_gone 'ScholarCal.app/Contents/MacOS/ScholarCal' 60 || die "ScholarCal did not quit. Quit it and run this again."
  fi
}

# Copies the new app next to the destination, then swaps it in with renames, so
# a failed copy never leaves a partial app where the old one was.
swap_app() { # source, dest
  rm -rf "$2.incoming" "$2.previous"
  if ! ditto "$1" "$2.incoming"; then
    rm -rf "$2.incoming"
    die "could not copy ScholarCal into place (try: SCHOLARCAL_DEST=\$HOME/Applications/ScholarCal.app)"
  fi
  if [ -e "$2" ]; then
    mv "$2" "$2.previous" || { rm -rf "$2.incoming"; die "cannot replace $2 (try: SCHOLARCAL_DEST=\$HOME/Applications/ScholarCal.app)"; }
  fi
  if ! mv "$2.incoming" "$2"; then
    [ -e "$2.previous" ] && [ ! -e "$2" ] && mv "$2.previous" "$2"
    rm -rf "$2.incoming"
    die "could not install into $2"
  fi
  rm -rf "$2.previous"
}

install_mac() {
  for tool in curl awk openssl base64 hdiutil ditto; do
    command -v "$tool" >/dev/null 2>&1 || die "missing $tool"
  done
  arch="$(mac_arch)"
  dest="${SCHOLARCAL_DEST:-/Applications/ScholarCal.app}"
  if [ -z "${SCHOLARCAL_DEST:-}" ] && [ ! -w /Applications ]; then
    mkdir -p "$HOME/Applications"
    dest="$HOME/Applications/ScholarCal.app"
  fi

  work="$(mktemp -d "${TMPDIR:-/tmp}/scholarcal-install.XXXXXX")"
  mnt="$work/mnt"
  trap 'hdiutil detach "$mnt" -quiet >/dev/null 2>&1 || true; rm -rf "$work"' EXIT INT TERM

  curl -fsSL "$FEED/latest-mac.yml" -o "$work/latest-mac.yml" || die "could not read the release manifest from $FEED"
  version="$(manifest_version < "$work/latest-mac.yml")"
  asset="$(pick_asset "$arch" < "$work/latest-mac.yml")" || die "no $arch disk image in the release manifest"
  file="${asset% *}"
  expected="${asset#* }"
  case "$file" in */*|..*|"") die "unexpected file name in manifest: $file" ;; esac

  say "Downloading ScholarCal $version ($arch)..."
  curl -fL --progress-bar "$FEED/$file" -o "$work/$file" || die "download failed"
  actual="$(sha512_b64 "$work/$file")"
  [ "$actual" = "$expected" ] || die "checksum mismatch for $file (expected $expected, got $actual). Nothing was installed."
  say "sha512 verified."

  mkdir -p "$mnt"
  hdiutil attach -nobrowse -readonly -quiet -mountpoint "$mnt" "$work/$file" || die "could not open the disk image"
  [ -d "$mnt/ScholarCal.app" ] || die "the disk image does not contain ScholarCal.app"
  ditto "$mnt/ScholarCal.app" "$work/ScholarCal.app"
  hdiutil detach "$mnt" -quiet >/dev/null 2>&1 || true

  quit_scholarcal "$dest"
  swap_app "$work/ScholarCal.app" "$dest"
  say "Installed ScholarCal $version at $dest."
  if [ "${SCHOLARCAL_NO_LAUNCH:-0}" != 1 ]; then open -a "$dest"; fi
  say "Later updates install from inside the app, or run this command again."
}

install_linux() {
  base="${SCHOLARCAL_DOWNLOAD_BASE_URL:-$SERVER/downloads}"
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; *) arch=arm64 ;; esac
  if command -v apt-get >/dev/null 2>&1; then file="ScholarCal-1.0.0-$arch.deb"; else file="ScholarCal-1.0.0-$arch.AppImage"; fi
  work="$(mktemp -d "${TMPDIR:-/tmp}/scholarcal-install.XXXXXX")"
  trap 'rm -rf "$work"' EXIT INT TERM
  say "Downloading $base/$file..."
  curl -fL "$base/$file" -o "$work/$file" || die "download failed"
  curl -fsSL "$base/SHA256SUMS" -o "$work/SHA256SUMS" || die "could not read SHA256SUMS"
  (cd "$work" && grep "  $file\$" SHA256SUMS | sha256sum -c -) || die "checksum verification failed. Nothing was installed."
  if [ "${file%.deb}" != "$file" ]; then
    sudo dpkg -i "$work/$file" || sudo apt-get install -f -y
  else
    mkdir -p "$HOME/Applications"
    chmod +x "$work/$file"
    mv "$work/$file" "$HOME/Applications/"
    say "Saved to $HOME/Applications/$file"
  fi
}

main() {
  case "$(uname -s)" in
    Darwin) install_mac ;;
    Linux) install_linux ;;
    *) die "unsupported system. On Windows run: npx scholarcal-desktop@latest update" ;;
  esac
}

if [ "${SCHOLARCAL_INSTALL_SOURCE_ONLY:-0}" != 1 ]; then
  main "$@"
fi
