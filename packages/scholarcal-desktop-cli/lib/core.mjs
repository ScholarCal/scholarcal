// Pure helpers for the scholarcal-desktop CLI (DSK-005). No I/O except the
// streaming hash, so they are unit-tested directly.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

export const COMMANDS = ['status', 'update', 'dev-install', 'restart', 'help', 'version']
export const DEFAULT_SERVER = 'https://scholarcal.com'

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/

export function parseVersion(value) {
  if (typeof value !== 'string') return null
  const match = SEMVER.exec(value.trim())
  if (!match) return null
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split('.') : [] }
}

/** Semver precedence (-1, 0, 1); throws on an invalid version. */
export function compareVersions(a, b) {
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

/** 'current' | 'update_available' | 'update_required' | 'not_installed' | 'unknown' */
export function updateNeed(installed, release) {
  if (!installed) return 'not_installed'
  if (!parseVersion(installed) || !release || !parseVersion(release.latest)) return 'unknown'
  if (parseVersion(release.minimum) && compareVersions(installed, release.minimum) < 0) return 'update_required'
  return compareVersions(installed, release.latest) < 0 ? 'update_available' : 'current'
}

const FLAGS = {
  '--json': 'json', '--dry-run': 'dryRun', '--force': 'force', '--no-relaunch': 'noRelaunch',
  '--unsigned': 'unsigned', '--companion': 'companion', '--skip-npm-ci': 'skipNpmCi',
  '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version',
}
const VALUES = { '--server': 'server', '--dest': 'dest', '--arch': 'arch' }

/** argv (without node and script) -> { command, positionals, options } or { error }. */
export function parseArgs(argv, env = {}) {
  const options = { server: env.SCHOLARCAL_URL || DEFAULT_SERVER }
  const positionals = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [name, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    if (FLAGS[name] && inline === undefined) options[FLAGS[name]] = true
    else if (VALUES[name]) {
      const value = inline ?? argv[++i]
      if (value === undefined || value === '' || (inline === undefined && value.startsWith('--'))) return { error: `${name} needs a value` }
      options[VALUES[name]] = value
    } else if (arg.startsWith('-') && arg !== '-') return { error: `Unknown option ${arg}` }
    else positionals.push(arg)
  }
  let command = positionals.shift()
  if (!command) command = options.version ? 'version' : 'help'
  if (options.help) command = 'help'
  if (!COMMANDS.includes(command)) return { error: `Unknown command "${command}". Try: ${COMMANDS.join(', ')}` }
  if (options.arch && !['arm64', 'x64'].includes(options.arch)) return { error: '--arch must be arm64 or x64' }
  try {
    const url = new URL(options.server)
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error()
    options.server = url.origin
  } catch { return { error: `--server must be an http(s) URL` } }
  if (command === 'dev-install' && positionals.length !== 1) return { error: 'dev-install needs the path to a smartcalendar checkout' }
  if (command !== 'dev-install' && positionals.length) return { error: `Unexpected argument "${positionals[0]}"` }
  return { command, positionals, options }
}

/**
 * Minimal reader for electron-builder's latest*.yml:
 *   version, path, sha512, releaseDate and files[] of { url, sha512, size }.
 */
export function parseLatestYml(text) {
  const out = { files: [] }
  let inFiles = false
  let current = null
  const unquote = v => v.trim().replace(/^(['"])(.*)\1$/, '$2')
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const top = /^([A-Za-z][\w]*):\s*(.*)$/.exec(raw)
    if (top) {
      inFiles = top[1] === 'files' && top[2] === ''
      current = null
      if (!inFiles) out[top[1]] = unquote(top[2])
      continue
    }
    if (!inFiles) continue
    const item = /^\s*-\s+([A-Za-z]\w*):\s*(.*)$/.exec(raw)
    if (item) {
      current = {}
      out.files.push(current)
      current[item[1]] = unquote(item[2])
      continue
    }
    const field = /^\s+([A-Za-z]\w*):\s*(.*)$/.exec(raw)
    if (field && current) current[field[1]] = unquote(field[2])
  }
  out.files = out.files
    .filter(f => f.url && f.sha512)
    .map(f => ({ url: f.url, sha512: f.sha512, size: f.size ? Number(f.size) : undefined }))
  if (!out.files.length && out.path && out.sha512) out.files.push({ url: out.path, sha512: out.sha512 })
  return out
}

export function manifestName(platform, arch = 'x64') {
  if (platform === 'darwin') return 'latest-mac.yml'
  if (platform === 'win32') return 'latest.yml'
  if (platform === 'linux') return arch === 'arm64' ? 'latest-linux-arm64.yml' : 'latest-linux.yml'
  throw new Error(`Unsupported platform ${platform}`)
}

/**
 * Picks this machine's file from a manifest. macOS: the zip (it unpacks into
 * /Applications without mounting anything) or, with kind 'dmg', the disk image;
 * the arm64 build on Apple Silicon, the x64 build on Intel, a universal build
 * for either. Windows: the NSIS installer. Linux: the AppImage.
 */
export function selectAsset(manifest, { platform, arch, kind } = {}) {
  const files = manifest?.files ?? []
  const ext = platform === 'darwin' ? (kind === 'dmg' ? '.dmg' : '.zip') : platform === 'win32' ? '.exe' : '.AppImage'
  const candidates = files.filter(f => f.url.endsWith(ext))
  if (platform !== 'darwin') {
    const archOf = f => (/[-_](arm64|x64|x86_64|amd64|ia32|aarch64)(?=\.[A-Za-z]+$)/.exec(f.url) || [])[1]
    const norm = a => ({ x86_64: 'x64', amd64: 'x64', aarch64: 'arm64' })[a] || a
    const named = candidates.find(f => norm(archOf(f)) === arch)
    // A multi-arch installer has no arch in its name; Windows on ARM also runs x64 builds.
    return named ?? candidates.find(f => !archOf(f)) ??
      (platform === 'win32' && arch === 'arm64' ? candidates.find(f => norm(archOf(f)) === 'x64') : null) ?? null
  }
  const isArm = f => /-arm64[-.]/.test(f.url)
  const isUniversal = f => /-universal[-.]/.test(f.url)
  const exact = candidates.find(f => (arch === 'arm64' ? isArm(f) : !isArm(f) && !isUniversal(f)))
  return exact ?? candidates.find(isUniversal) ?? null
}

export function sha512Base64(buffer) {
  return createHash('sha512').update(buffer).digest('base64')
}

/** Accepts electron-builder's base64 digest or a hex one. */
export function digestMatches(actualBase64, expected) {
  if (typeof expected !== 'string' || !expected) return false
  const value = expected.trim()
  if (/^[0-9a-f]{128}$/i.test(value)) return Buffer.from(value, 'hex').toString('base64') === actualBase64
  return value === actualBase64
}

export function hashFile(file, algorithm = 'sha512') {
  return new Promise((resolve, reject) => {
    const hash = createHash(algorithm)
    createReadStream(file).on('error', reject).on('data', chunk => hash.update(chunk)).on('end', () => resolve(hash.digest('base64')))
  })
}

export async function verifySha512(file, expected) {
  const actual = await hashFile(file)
  return { ok: digestMatches(actual, expected), actual }
}

/** Where `dev-install` finds electron-builder's --dir output. */
export function devBuildOutput({ platform, arch }) {
  if (platform === 'darwin') return arch === 'arm64' ? 'dist/mac-arm64/ScholarCal.app' : 'dist/mac/ScholarCal.app'
  if (platform === 'win32') return arch === 'arm64' ? 'dist/win-arm64-unpacked' : 'dist/win-unpacked'
  return arch === 'arm64' ? 'dist/linux-arm64-unpacked' : 'dist/linux-unpacked'
}

/**
 * Whether an installed desktop build's companion understands { quitForUpdate }.
 * 1.0.0 and 1.0.1 predate it; every later build has it.
 */
export function supportsQuitForUpdate(installedVersion) {
  return Boolean(parseVersion(installedVersion)) && compareVersions(installedVersion, '1.0.1') > 0
}

/** Classifies a process command line as the desktop app or its companion. */
export function processRole(commandLine) {
  if (/--type=/.test(commandLine)) return null // Chromium helper processes
  if (/ScholarCal Companion(\.app|\.exe)/.test(commandLine)) return 'standalone-companion'
  if (/--scholarcal-companion|--from-scholarcal/.test(commandLine)) return 'companion'
  return 'app'
}
