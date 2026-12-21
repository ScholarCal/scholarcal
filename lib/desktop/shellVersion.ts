/**
 * Desktop shell versions (DSK-001).
 *
 * The ScholarCal desktop app and its bundled companion are thin native shells:
 * their windows load scholarcal.com, so every UI or web change reaches them on
 * the next web deploy ("just synced"). Only native shell changes (electron/,
 * the companion's main-process code, entitlements, icons) need a new binary.
 *
 * `latest` is the newest published shell; `minimum` is the oldest shell the
 * server still supports. A shell below `minimum` must update before use.
 * Values come from lib/desktop/release.json (bumped by the Desktop release
 * workflow) and can be overridden with DESKTOP_LATEST_VERSION /
 * DESKTOP_MINIMUM_VERSION / DESKTOP_RELEASE_NOTES without a code change.
 */
import releaseFile from './release.json'

export type ShellRelease = { latest: string; minimum: string; notes: string }
export type ShellStatus = 'current' | 'update_available' | 'update_required' | 'unknown'

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export function parseVersion(value: unknown): { core: [number, number, number]; pre: string[] } | null {
  if (typeof value !== 'string') return null
  const match = SEMVER.exec(value.trim())
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  }
}

/** Semver precedence: -1, 0 or 1. Throws on an unparseable version. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) throw new Error(`Invalid version: ${!left ? a : b}`)
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1
  }
  // A release outranks its prereleases (1.2.0 > 1.2.0-beta.1).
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

/** Where a running shell stands relative to the published release. */
export function shellStatus(current: string | null | undefined, release: Pick<ShellRelease, 'latest' | 'minimum'>): ShellStatus {
  if (!current || !parseVersion(current)) return 'unknown'
  if (compareVersions(current, release.minimum) < 0) return 'update_required'
  if (compareVersions(current, release.latest) < 0) return 'update_available'
  return 'current'
}

/**
 * The effective release: env overrides win over the repo file, invalid values
 * are ignored, and `minimum` never exceeds `latest` (a shell cannot be told to
 * install a version that does not exist).
 */
export function resolveShellRelease(
  env: Record<string, string | undefined> = process.env,
  file: Partial<ShellRelease> = releaseFile,
): ShellRelease {
  const pick = (override: string | undefined, fallback: unknown, last: string) => {
    if (parseVersion(override)) return override!.trim().replace(/^v/, '')
    if (parseVersion(fallback)) return String(fallback).trim().replace(/^v/, '')
    return last
  }
  const latest = pick(env.DESKTOP_LATEST_VERSION, file.latest, '0.0.0')
  let minimum = pick(env.DESKTOP_MINIMUM_VERSION, file.minimum, '0.0.0')
  if (compareVersions(minimum, latest) > 0) minimum = latest
  const notes = (env.DESKTOP_RELEASE_NOTES ?? file.notes ?? '').toString().slice(0, 2000)
  return { latest, minimum, notes }
}

/**
 * Release asset names. They match electron-builder's artifactName settings:
 * mac `${productName}-${version}-${arch}.${ext}` and the Windows multi-arch
 * installer `${productName}-Setup-${version}.exe` (set by the release workflow).
 */
export function releaseAssetNames(version: string) {
  return {
    'mac-arm64': `ScholarCal-${version}-arm64.dmg`,
    'mac-x64': `ScholarCal-${version}-x64.dmg`,
    'win-x64': `ScholarCal-Setup-${version}.exe`,
    'win-arm64': `ScholarCal-Setup-${version}.exe`,
  } as const
}

export function downloadUrls(origin: string, version: string): Record<string, string> {
  const base = origin.replace(/\/+$/, '') + '/api/desktop/feed/'
  return Object.fromEntries(
    Object.entries(releaseAssetNames(version)).map(([target, file]) => [target, base + encodeURIComponent(file)]),
  )
}
