#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ELECTRON_DIR="$ROOT_DIR/electron"
DIST_DIR="$ELECTRON_DIR/dist"
DOWNLOADS_DIR="$ROOT_DIR/public/downloads"
STAGING_DIR="$ROOT_DIR/public/.downloads-staging"
VERSION="1.0.0"

ARTIFACTS=(
  "ScholarCal-${VERSION}-arm64.dmg"
  "ScholarCal-${VERSION}-x64.dmg"
  "ScholarCal-${VERSION}-arm64.zip"
  "ScholarCal-${VERSION}-x64.zip"
  "ScholarCal-Setup-${VERSION}-x64.exe"
  "ScholarCal-Setup-${VERSION}-arm64.exe"
  "ScholarCal-${VERSION}-x64.deb"
  "ScholarCal-${VERSION}-arm64.deb"
  "ScholarCal-${VERSION}-x64.AppImage"
  "ScholarCal-${VERSION}-arm64.AppImage"
)

echo "Preparing desktop release output..."
rm -rf "$STAGING_DIR"
mkdir -p "$STAGING_DIR"

echo "Cleaning Electron dist..."
rm -rf "$DIST_DIR"

cd "$ELECTRON_DIR"

run_build() {
  local label="$1"
  shift
  local expected_csv="$1"
  shift
  local -a expected
  IFS=',' read -r -a expected <<< "$expected_csv"

  echo "Building $label..."
  if "$@"; then
    return 0
  fi

  for artifact in "${expected[@]}"; do
    if [[ ! -f "$DIST_DIR/$artifact" ]]; then
      echo "$label build failed and did not produce $artifact." >&2
      return 1
    fi
  done

  echo "$label build returned a nonzero exit code, but expected artifacts exist; continuing." >&2
}

# Guard: refuse to build macOS release artifacts without Developer ID signing.
# Unsigned mac builds are rejected by Gatekeeper as "ScholarCal is damaged".
# Opt into an unsigned local/dev build with ALLOW_UNSIGNED=1.
if [[ -z "${CSC_LINK:-}" || -z "${APPLE_ID:-}" || -z "${APPLE_TEAM_ID:-}" ]]; then
  if [[ "${ALLOW_UNSIGNED:-0}" != "1" ]]; then
    echo "ERROR: Apple signing credentials (CSC_LINK, APPLE_ID, APPLE_TEAM_ID) are not set." >&2
    echo "       Unsigned macOS builds are rejected by Gatekeeper ('app is damaged')." >&2
    echo "       Set the signing env vars for a release, or re-run with ALLOW_UNSIGNED=1 for a local/dev build." >&2
    exit 1
  fi
  echo "WARNING: building UNSIGNED macOS artifacts (ALLOW_UNSIGNED=1) — do NOT distribute these." >&2
fi

echo "Building macOS DMGs..."
run_build \
  "macOS packages" \
  "ScholarCal-${VERSION}-arm64.dmg,ScholarCal-${VERSION}-x64.dmg,ScholarCal-${VERSION}-arm64.zip,ScholarCal-${VERSION}-x64.zip" \
  npm run dist:mac -- --publish never

echo "Building Windows installers..."
run_build \
  "Windows installers" \
  "ScholarCal-Setup-${VERSION}-x64.exe,ScholarCal-Setup-${VERSION}-arm64.exe" \
  npm run dist:win -- --publish never

echo "Building Linux packages..."
run_build \
  "Linux packages" \
  "ScholarCal-${VERSION}-x64.deb,ScholarCal-${VERSION}-arm64.deb,ScholarCal-${VERSION}-x64.AppImage,ScholarCal-${VERSION}-arm64.AppImage" \
  npm run dist:linux -- --publish never

echo "Copying release artifacts..."
missing=0
for artifact in "${ARTIFACTS[@]}"; do
  if [[ -f "$DIST_DIR/$artifact" ]]; then
    cp "$DIST_DIR/$artifact" "$STAGING_DIR/$artifact"
  else
    echo "Missing expected artifact: $artifact" >&2
    missing=1
  fi
done

if [[ "$missing" -ne 0 ]]; then
  echo "Release build did not produce every expected artifact." >&2
  exit 1
fi

echo "Writing SHA256SUMS..."
cd "$STAGING_DIR"
shasum -a 256 "${ARTIFACTS[@]}" > SHA256SUMS

rm -rf "$DOWNLOADS_DIR"
mv "$STAGING_DIR" "$DOWNLOADS_DIR"

echo "Desktop release artifacts are ready in public/downloads."
