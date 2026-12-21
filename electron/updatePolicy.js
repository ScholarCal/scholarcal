// Pure decisions for desktop shell updates (DSK-003). No Electron imports, so
// vitest can load it directly. Keep compareVersions in step with
// lib/desktop/shellVersion.ts and the CLI's core.mjs (shared test table in
// lib/desktop/versionParity.test.ts).

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

function parseVersion(value) {
  if (typeof value !== 'string') return null
  const match = SEMVER.exec(value.trim())
  if (!match) return null
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split('.') : [] }
}

function compareVersions(a, b) {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) throw new Error('Invalid version: ' + (!left ? a : b))
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1
  }
  if (!left.pre.length || !right.pre.length) {
    return left.pre.length === right.pre.length ? 0 : left.pre.length ? -1 : 1
  }
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i]
    const y = right.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1
    if (xn !== yn) return xn ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

function shellStatus(current, release) {
  if (!current || !parseVersion(current) || !release) return 'unknown'
  if (parseVersion(release.minimum) && compareVersions(current, release.minimum) < 0) return 'update_required'
  if (parseVersion(release.latest) && compareVersions(current, release.latest) < 0) return 'update_available'
  return 'current'
}

/**
 * Whether electron-updater can replace this install in place. macOS needs the
 * signed zip build (Squirrel.Mac refuses unsigned apps), Windows the NSIS
 * install, Linux only the AppImage. Development runs never self-update.
 */
function canAutoUpdate({ platform, isPackaged, env = {} }) {
  if (!isPackaged) return false
  if (platform === 'darwin' || platform === 'win32') return true
  return platform === 'linux' && Boolean(env.APPIMAGE)
}

/**
 * Which prompt to show.
 *   'ready'             non-blocking "Update ready — Restart"
 *   'download'          non-blocking, the in-place update failed: offer the download page
 *   'required-restart'  blocking: shell below minimum and the update is downloaded
 *   'required-wait'     blocking: shell below minimum, download in progress
 *   'required-download' blocking: shell below minimum, no in-place update possible
 *   'none'
 * `prompted` holds the keys already shown, so each prompt appears once per version.
 */
function nextPrompt({ status, canAuto, downloadedVersion, failed, latest, prompted = new Set() }) {
  const required = status === 'update_required'
  if (required) {
    if (downloadedVersion) return 'required-restart'
    if (canAuto && !failed) return prompted.has('required-wait:' + latest) ? 'none' : 'required-wait'
    return 'required-download'
  }
  if (downloadedVersion) return prompted.has('ready:' + downloadedVersion) ? 'none' : 'ready'
  if (status === 'update_available' && (failed || !canAuto)) {
    return prompted.has('download:' + latest) ? 'none' : 'download'
  }
  return 'none'
}

/** A companion "Restart to update" request is honoured only while fresh. */
function isFreshRequest(request, now, maxAgeMs = 2 * 60_000) {
  return Boolean(request && request.action === 'restart' && typeof request.at === 'number' &&
    request.at <= now + 5_000 && now - request.at <= maxAgeMs)
}

/** How the desktop process starts the bundled companion (mirrors launchCompanion.js). */
function companionLaunchArgs({ isPackaged, dirname, join }) {
  return isPackaged ? ['--scholarcal-companion'] : [join(dirname, '..', 'companion'), '--from-scholarcal']
}

/**
 * The current release's installer for this machine (from /api/desktop/version
 * download_urls), so a manual update installs the advertised version rather
 * than whatever the marketing download page links to.
 */
function manualDownloadUrl(release, { platform, arch }) {
  const urls = release && release.download_urls
  if (!urls || typeof urls !== 'object') return (release && release.release_page) || null
  const os = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : null
  const key = os && `${os}-${arch === 'arm64' ? 'arm64' : 'x64'}`
  const url = key && urls[key]
  return typeof url === 'string' && /^https?:\/\//.test(url) ? url : (release.release_page || null)
}

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

module.exports = {
  CHECK_INTERVAL_MS, parseVersion, compareVersions, shellStatus, canAutoUpdate, nextPrompt,
  isFreshRequest, companionLaunchArgs, manualDownloadUrl,
}
