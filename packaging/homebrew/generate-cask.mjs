#!/usr/bin/env node
// Renders the Homebrew cask for the ScholarCal desktop app (DSK-006).
//
//   node packaging/homebrew/generate-cask.mjs --version 1.2.0 \
//     --arm64-dmg dist/ScholarCal-1.2.0-arm64.dmg --x64-dmg dist/ScholarCal-1.2.0-x64.dmg > Casks/scholarcal.rb
//   (or --arm64-sha256 <hex> --x64-sha256 <hex>)
//
// The download URLs go through scholarcal.com's feed (/api/desktop/feed), which
// redirects to the GitHub release asset; the release repository is private, so
// Homebrew cannot download from GitHub directly.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const DEFAULT_FEED = 'https://scholarcal.com/api/desktop/feed'
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const SHA256 = /^[0-9a-f]{64}$/

export function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** Validates every interpolated value, so nothing can break out of the Ruby strings. */
/** @param {{ version: string, arm64Sha256: string, x64Sha256: string, feedUrl?: string, homepage?: string }} options */
export function renderCask({ version, arm64Sha256, x64Sha256, feedUrl = DEFAULT_FEED, homepage = 'https://scholarcal.com/' }) {
  if (!SEMVER.test(String(version))) throw new Error(`Invalid version: ${version}`)
  for (const [name, value] of [['arm64', arm64Sha256], ['x64', x64Sha256]]) {
    if (!SHA256.test(String(value))) throw new Error(`Invalid ${name} sha256: ${value}`)
  }
  const feed = new URL(feedUrl)
  if (feed.protocol !== 'https:' || /["#\\{}]/.test(feedUrl)) throw new Error(`Invalid feed URL: ${feedUrl}`)
  const base = feedUrl.replace(/\/+$/, '')
  const origin = feed.origin
  return `cask "scholarcal" do
  arch arm: "arm64", intel: "x64"

  version "${version}"
  sha256 arm:   "${arm64Sha256}",
         intel: "${x64Sha256}"

  url "${base}/ScholarCal-#{version}-#{arch}.dmg"
  name "ScholarCal"
  desc "Calendar, meeting recorder and desktop companion"
  homepage "${homepage}"

  livecheck do
    url "${origin}/api/desktop/version"
    strategy :json do |json|
      json["latest"]
    end
  end

  auto_updates true
  depends_on macos: ">= :catalina"

  app "ScholarCal.app"

  uninstall quit: "com.scholarcal.app"

  zap trash: [
    "~/Library/Application Support/ScholarCal",
    "~/Library/Application Support/ScholarCal Companion",
    "~/Library/Application Support/ScholarCal Updates",
    "~/Library/Caches/com.scholarcal.app",
    "~/Library/Caches/com.scholarcal.app.ShipIt",
    "~/Library/Caches/scholarcal-desktop-updater",
    "~/Library/HTTPStorages/com.scholarcal.app",
    "~/Library/Logs/ScholarCal",
    "~/Library/Preferences/com.scholarcal.app.plist",
    "~/Library/Saved Application State/com.scholarcal.app.savedState",
  ]
end
`
}

export function parseCliArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]
    const value = argv[i + 1]
    if (!key?.startsWith('--') || value === undefined) throw new Error(`Bad argument near ${key}`)
    out[key.slice(2)] = value
  }
  return out
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = parseCliArgs(process.argv.slice(2))
    process.stdout.write(renderCask({
      version: String(args.version || '').replace(/^v/, ''),
      arm64Sha256: args['arm64-sha256'] || (args['arm64-dmg'] && sha256File(args['arm64-dmg'])),
      x64Sha256: args['x64-sha256'] || (args['x64-dmg'] && sha256File(args['x64-dmg'])),
      feedUrl: args.feed || DEFAULT_FEED,
    }))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
