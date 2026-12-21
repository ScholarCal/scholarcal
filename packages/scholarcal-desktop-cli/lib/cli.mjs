// scholarcal-desktop: status / update / dev-install / restart (DSK-005).
//
// Only the native desktop shell is installed here. The app's UI loads
// scholarcal.com and is already current after every web deploy.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  compareVersions, devBuildOutput, manifestName, parseArgs, parseLatestYml, processRole,
  selectAsset, supportsQuitForUpdate, updateNeed, verifySha512,
} from './core.mjs'

const VERSION = '0.1.0'
const HELP = `scholarcal-desktop ${VERSION}: install and update the ScholarCal desktop app

Usage:
  scholarcal-desktop status [--json]             installed versions, running processes, latest release
  scholarcal-desktop update [--dry-run] [--force] [--dest <ScholarCal.app>] [--no-relaunch]
                                                 download, verify (sha512), quit, replace, relaunch
  scholarcal-desktop dev-install <repo> [--unsigned] [--companion] [--skip-npm-ci] [--dest <path>]
                                                 build electron/ (with the bundled companion) from a checkout and install it
  scholarcal-desktop restart                     restart the app and its companion

Options: --server <url> (default https://scholarcal.com, or SCHOLARCAL_URL), --arch arm64|x64

UI and web changes need no update: the app loads scholarcal.com. Only native shell
changes ship as a new release.`

export function defaultSys() {
  const run = promisify(execFile)
  return {
    platform: process.platform,
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    env: process.env,
    home: os.homedir(),
    tmpdir: os.tmpdir(),
    fetch: globalThis.fetch,
    fs,
    exec: async (file, args, options = {}) => {
      const { stdout } = await run(file, args, { maxBuffer: 16 * 1024 * 1024, windowsHide: true, ...options })
      return stdout
    },
    // Inherits stdio; resolves with the exit code.
    spawnWait: (file, args, options = {}) => new Promise((resolve, reject) => {
      const child = spawn(file, args, { stdio: 'inherit', windowsHide: true, ...options })
      child.once('error', reject)
      child.once('exit', code => resolve(code ?? 1))
    }),
    spawnDetached: (file, args, { input, ...options } = {}) => {
      const child = spawn(file, args, { detached: true, stdio: [input ? 'pipe' : 'ignore', 'ignore', 'ignore'], windowsHide: true, ...options })
      child.once('error', () => {})
      if (input) { child.stdin.on('error', () => {}); child.stdin.end(input) }
      child.unref()
    },
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    log: (...args) => console.log(...args),
    error: (...args) => console.error(...args),
  }
}

// ---------------------------------------------------------------- install facts

export function appCandidates(sys) {
  if (sys.platform === 'darwin') {
    return [
      { role: 'app', path: '/Applications/ScholarCal.app' },
      { role: 'app', path: path.join(sys.home, 'Applications', 'ScholarCal.app') },
      { role: 'standalone-companion', path: '/Applications/ScholarCal Companion.app' },
      { role: 'standalone-companion', path: path.join(sys.home, 'Applications', 'ScholarCal Companion.app') },
    ]
  }
  if (sys.platform === 'win32') {
    const local = sys.env.LOCALAPPDATA || path.join(sys.home, 'AppData', 'Local')
    const programs = sys.env.ProgramFiles || 'C:\\Program Files'
    return [
      { role: 'app', path: path.win32.join(local, 'Programs', 'ScholarCal', 'ScholarCal.exe') },
      // electron-builder may name the per-user install folder after the package name.
      { role: 'app', path: path.win32.join(local, 'Programs', 'scholarcal-desktop', 'ScholarCal.exe') },
      { role: 'app', path: path.win32.join(programs, 'ScholarCal', 'ScholarCal.exe') },
      { role: 'app', path: path.win32.join(local, 'Programs', 'ScholarCal-dev', 'ScholarCal.exe') },
      { role: 'standalone-companion', path: path.win32.join(local, 'Programs', 'ScholarCal Companion', 'ScholarCal Companion.exe') },
    ]
  }
  return []
}

export function executableFor(sys, appPath) {
  return sys.platform === 'darwin' ? path.join(appPath, 'Contents', 'MacOS', 'ScholarCal') : appPath
}

async function readVersion(sys, appPath) {
  try {
    if (sys.platform === 'darwin') {
      const plist = path.join(appPath, 'Contents', 'Info.plist')
      const text = sys.fs.readFileSync(plist, 'utf8')
      const match = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(text)
      if (match) return match[1]
      return (await sys.exec('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist])).trim() || null
    }
    if (sys.platform === 'win32') {
      const out = await sys.exec('powershell.exe', ['-NoProfile', '-Command',
        `(Get-Item -LiteralPath '${appPath.replace(/'/g, "''")}').VersionInfo.ProductVersion`])
      // Windows reports four-part file versions (1.0.0.0); keep the semver part.
      const raw = out.trim().split(/\s+/)[0] || ''
      return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/.exec(raw)?.[0] ?? null
    }
  } catch { /* unreadable */ }
  return null
}

export async function findInstalls(sys) {
  const found = []
  for (const candidate of appCandidates(sys)) {
    if (!sys.fs.existsSync(candidate.path)) continue
    found.push({ ...candidate, version: await readVersion(sys, candidate.path) })
  }
  return found
}

export async function listProcesses(sys) {
  try {
    if (sys.platform === 'win32') {
      const out = await sys.exec('powershell.exe', ['-NoProfile', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name like 'ScholarCal%'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"])
      if (!out.trim()) return []
      const rows = [].concat(JSON.parse(out))
      return rows.map(r => ({ pid: r.ProcessId, command: r.CommandLine || '', role: processRole(r.CommandLine || '') })).filter(p => p.role)
    }
    const out = await sys.exec('ps', ['-axo', 'pid=,command='])
    return out.split('\n')
      .map(line => /^\s*(\d+)\s+(.*)$/.exec(line))
      .filter(m => m && /ScholarCal(\.app| Companion\.app)\/Contents\/MacOS\//.test(m[2]))
      .map(m => ({ pid: Number(m[1]), command: m[2], role: processRole(m[2]) }))
      .filter(p => p.role)
  } catch { return [] }
}

async function getJson(sys, url) {
  const res = await sys.fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.json()
}

async function latestRelease(sys, options, current) {
  const query = current ? `?current=${encodeURIComponent(current)}` : ''
  return getJson(sys, `${options.server}/api/desktop/version${query}`)
}

// ---------------------------------------------------------------- quit / launch

/**
 * Quits gracefully: the bundled companion first (it settles any recording,
 * the same { quitForUpdate } message the in-app updater sends), then the app.
 * Never force-kills; returns false if something is still running.
 */
export async function quitApp(sys, appPath, { timeoutMs = 10 * 60_000 } = {}) {
  let running = (await listProcesses(sys)).filter(p => p.role === 'app' || p.role === 'companion')
  if (!running.length) return true
  if (running.some(p => p.role === 'companion')) {
    const installed = [appPath, ...(await findInstalls(sys)).filter(i => i.role === 'app').map(i => i.path)]
      .find(candidate => sys.fs.existsSync(candidate))
    const version = installed ? await readVersion(sys, installed) : null
    if (installed && supportsQuitForUpdate(version)) {
      sys.log('Asking the companion to finish any recording and quit…')
      sys.spawnDetached(executableFor(sys, installed), ['--scholarcal-companion'], {
        input: JSON.stringify({ quitForUpdate: true, issuedAt: Date.now() }) + '\n',
      })
    } else {
      // Companions before the update protocol would only open their window.
      sys.log('The running companion is too old to quit on request. Stop any recording, then choose')
      sys.log('"Quit companion" from its menu-bar robot (tray icon on Windows). Waiting for it to close…')
    }
    running = await waitGone(sys, 'companion', timeoutMs)
    if (running.some(p => p.role === 'companion')) return false
  }
  const apps = running.filter(p => p.role === 'app')
  if (apps.length) {
    sys.log('Quitting ScholarCal…')
    if (sys.platform === 'darwin') {
      await sys.exec('/usr/bin/osascript', ['-e', 'tell application id "com.scholarcal.app" to quit']).catch(() => {})
    } else if (sys.platform === 'win32') {
      for (const p of apps) await sys.exec('taskkill.exe', ['/PID', String(p.pid)]).catch(() => {})
    } else {
      for (const p of apps) { try { process.kill(p.pid, 'SIGTERM') } catch {} }
    }
    running = await waitGone(sys, 'app', 60_000)
  }
  return !running.some(p => p.role === 'app' || p.role === 'companion')
}

async function waitGone(sys, role, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let running = await listProcesses(sys)
  while (running.some(p => p.role === role) && Date.now() < deadline) {
    await sys.sleep(1000)
    running = await listProcesses(sys)
  }
  return running
}

export function launch(sys, appPath, args = []) {
  if (sys.platform === 'darwin') sys.spawnDetached('/usr/bin/open', ['-a', appPath, ...(args.length ? ['--args', ...args] : [])])
  else sys.spawnDetached(appPath, args)
}

// ---------------------------------------------------------------- Dock (macOS)

const PLIST_BUDDY = '/usr/libexec/PlistBuddy'
const DOCK_DOMAIN = 'com.apple.dock'
const MAC_BUNDLE_ID = 'com.scholarcal.app'

function dockTilePath(url) {
  let value = String(url || '').trim().replace(/^file:\/\/(localhost)?/, '')
  try { value = decodeURIComponent(value) } catch {}
  return value.length > 1 ? value.replace(/\/+$/, '') : value
}

/** The Dock tiles in one list of the exported Dock settings, in order. */
async function dockTiles(sys, file, list) {
  const read = key => sys.exec(PLIST_BUDDY, ['-c', `Print ${key}`, file]).then(out => String(out).trim(), () => null)
  const tiles = []
  for (let index = 0; index < 500; index += 1) {
    const at = `:${list}:${index}`
    if (await read(`${at}:tile-type`) === null) break
    tiles.push({
      index,
      path: dockTilePath(await read(`${at}:tile-data:file-data:_CFURLString`)),
      bundleId: await read(`${at}:tile-data:bundle-identifier`),
    })
  }
  return tiles
}

/**
 * DSK-014: after an update the Dock's pinned ScholarCal tile still carries a
 * saved link to the app as it was before the update, so the Dock does not
 * recognise the updated app as that tile and adds a second ScholarCal icon
 * (a "recent application") at the far right. This drops the stale link from
 * the pinned tile, so the Dock finds the app by its path again, and removes
 * ScholarCal's recent-application tiles. Nothing else in the Dock changes, and
 * the tile keeps its place.
 *
 * `onlyDuplicates` is the check after relaunch: it acts only when a second
 * icon actually appeared. Best effort: a Dock that cannot be read or written
 * never fails the install. Returns true when the Dock was refreshed.
 */
export async function refreshMacDockTile(sys, dest, { onlyDuplicates = false } = {}) {
  let work = null
  try {
    work = sys.fs.mkdtempSync(path.join(sys.tmpdir, 'scholarcal-dock-'))
    const file = path.join(work, 'dock.plist')
    await sys.exec('/usr/bin/defaults', ['export', DOCK_DOMAIN, file])
    const pinned = (await dockTiles(sys, file, 'persistent-apps')).filter(tile => tile.path === dest)
    if (!pinned.length) return false
    const recents = (await dockTiles(sys, file, 'recent-apps'))
      .filter(tile => tile.path === dest || tile.bundleId === MAC_BUNDLE_ID)
    if (onlyDuplicates && !recents.length) return false
    const edit = command => sys.exec(PLIST_BUDDY, ['-c', command, file]).then(() => true, () => false)
    let changed = false
    for (const tile of pinned) {
      // The saved link, plus the dates and id the Dock keeps with it. The Dock writes all of them again.
      for (const key of ['tile-data:book', 'tile-data:file-mod-date', 'tile-data:parent-mod-date', 'GUID']) {
        if (await edit(`Delete :persistent-apps:${tile.index}:${key}`)) changed = true
      }
    }
    // Highest index first, so the earlier indexes stay valid.
    for (const tile of recents.reverse()) {
      if (await edit(`Delete :recent-apps:${tile.index}`)) changed = true
    }
    if (!changed) return false
    await sys.exec('/usr/bin/defaults', ['import', DOCK_DOMAIN, file])
    await sys.exec('/usr/bin/killall', ['Dock'])
    return true
  } catch {
    return false
  } finally {
    if (work) { try { sys.fs.rmSync(work, { recursive: true, force: true }) } catch {} }
  }
}

/** Relaunches the updated Mac app with one Dock icon (DSK-014). */
async function launchMacUpdated(sys, dest, { relaunch = true } = {}) {
  await refreshMacDockTile(sys, dest)
  if (!relaunch) return
  // The Dock restarts in the background after a refresh; give it a moment.
  await sys.sleep(2000)
  launch(sys, dest)
  await sys.sleep(8000)
  if (await refreshMacDockTile(sys, dest, { onlyDuplicates: true })) {
    sys.log('Removed a second ScholarCal icon the Dock added after the update.')
  }
}

// ---------------------------------------------------------------- commands

async function status(sys, options) {
  const installs = await findInstalls(sys)
  const processes = await listProcesses(sys)
  const app = installs.find(i => i.role === 'app')
  let release = null
  let releaseError = null
  try { release = await latestRelease(sys, options, app?.version) } catch (error) { releaseError = error.message }
  const need = updateNeed(app?.version, release)
  const report = {
    platform: `${sys.platform}-${sys.arch}`, installs, processes: processes.map(({ pid, role }) => ({ pid, role })),
    latest: release?.latest ?? null, minimum: release?.minimum ?? null, update: need, error: releaseError,
    note: 'UI and web changes are synced from scholarcal.com; only native shell changes need an update.',
  }
  if (options.json) { sys.log(JSON.stringify(report, null, 2)); return 0 }
  sys.log(`Platform:  ${report.platform}`)
  if (!installs.length) sys.log('Installed: none found')
  for (const i of installs) sys.log(`Installed: ${i.role === 'app' ? 'ScholarCal' : 'ScholarCal Companion (standalone)'} ${i.version ?? '?'}  ${i.path}`)
  sys.log(`Running:   ${processes.length ? processes.map(p => `${p.role} (pid ${p.pid})`).join(', ') : 'nothing'}`)
  sys.log(`Latest:    ${release ? `${release.latest} (minimum ${release.minimum})` : `unknown (${releaseError})`}`)
  const words = {
    current: 'up to date', update_available: 'update available: run `scholarcal-desktop update`',
    update_required: 'UPDATE REQUIRED: this version is below the minimum; run `scholarcal-desktop update`',
    not_installed: 'not installed: run `scholarcal-desktop update` to install', unknown: 'unknown',
  }
  sys.log(`Update:    ${words[need]}`)
  sys.log(report.note)
  return 0
}

function defaultDest(sys, installs) {
  const existing = installs.find(i => i.role === 'app' && !/ScholarCal-dev/.test(i.path))
  if (existing) return existing.path
  return sys.platform === 'darwin' ? '/Applications/ScholarCal.app'
    : path.win32.join(sys.env.LOCALAPPDATA || path.join(sys.home, 'AppData', 'Local'), 'Programs', 'ScholarCal', 'ScholarCal.exe')
}

async function download(sys, url, file) {
  const res = await sys.fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url}`)
  await pipeline(Readable.fromWeb(res.body), sys.fs.createWriteStream(file))
}

async function update(sys, options) {
  if (!['darwin', 'win32'].includes(sys.platform)) {
    sys.error('update supports macOS and Windows. On Linux, download the AppImage from https://scholarcal.com/download.')
    return 1
  }
  const arch = options.arch || sys.arch
  const installs = await findInstalls(sys)
  const dest = options.dest || defaultDest(sys, installs)
  const installed = installs.find(i => i.path === dest)?.version ?? null
  const release = await latestRelease(sys, options, installed)
  const need = updateNeed(installed, release)
  sys.log(`Installed ${installed ?? 'none'} at ${dest}; latest ${release.latest} (minimum ${release.minimum}).`)
  if (need === 'current' && !options.force) {
    sys.log('Already up to date. UI changes arrive automatically; nothing to install.')
    return 0
  }
  const manifestUrl = `${options.server}/api/desktop/feed/${manifestName(sys.platform, arch)}`
  const res = await sys.fetch(manifestUrl)
  if (!res.ok) throw new Error(`${manifestUrl} answered ${res.status}`)
  const manifest = parseLatestYml(await res.text())
  if (manifest.version && release.latest && compareVersions(manifest.version, release.latest) !== 0) {
    sys.log(`Note: the feed manifest is ${manifest.version} while the server reports ${release.latest}; installing ${manifest.version}.`)
  }
  const asset = selectAsset(manifest, { platform: sys.platform, arch })
  if (!asset) throw new Error(`No ${sys.platform}-${arch} build in ${manifestUrl}`)
  const work = sys.fs.mkdtempSync(path.join(sys.tmpdir, 'scholarcal-update-'))
  const file = path.join(work, path.basename(asset.url))
  try {
    sys.log(`Downloading ${asset.url}…`)
    await download(sys, `${options.server}/api/desktop/feed/${encodeURIComponent(asset.url)}`, file)
    const check = await verifySha512(file, asset.sha512)
    if (!check.ok) throw new Error(`Checksum mismatch for ${asset.url}: expected ${asset.sha512}, got ${check.actual}. Nothing was installed.`)
    sys.log('sha512 verified.')
    if (options.dryRun) {
      sys.log(`Dry run: would quit ScholarCal, install ${manifest.version} into ${dest}, and relaunch.`)
      return 0
    }
    if (!(await quitApp(sys, dest))) {
      sys.error('ScholarCal or its companion is still running (perhaps saving a recording). Quit it and run update again.')
      return 1
    }
    if (sys.platform === 'darwin') await installMacZip(sys, file, dest, work)
    else {
      sys.log('Running the installer silently…')
      const code = await sys.spawnWait(file, ['/S'])
      if (code !== 0) throw new Error(`Installer exited with ${code}`)
    }
    sys.log(`Installed ScholarCal ${manifest.version}.`)
    if (sys.platform === 'darwin') await launchMacUpdated(sys, dest, { relaunch: !options.noRelaunch })
    else if (!options.noRelaunch) launch(sys, defaultDest(sys, await findInstalls(sys)))
    return 0
  } finally {
    try { sys.fs.rmSync(work, { recursive: true, force: true }) } catch {}
  }
}

/** Unpacks the verified zip and swaps the bundle, keeping the old one until the copy succeeded. */
async function installMacZip(sys, zip, dest, work) {
  const unpacked = path.join(work, 'unpacked')
  await sys.exec('/usr/bin/ditto', ['-x', '-k', zip, unpacked])
  const app = path.join(unpacked, 'ScholarCal.app')
  if (!sys.fs.existsSync(app)) throw new Error('The download did not contain ScholarCal.app')
  await sys.exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]).catch(() => {
    sys.log('Warning: the downloaded app is not validly signed; macOS may refuse to open it.')
  })
  await swapMacApp(sys, app, dest)
}

/**
 * Copies `source` next to `dest` first and only then swaps it in with renames,
 * so a failed copy (disk full, permissions) never leaves a partial app at the
 * launch path; the previous app is restored if the swap itself fails.
 *
 * DSK-014: an installed app is updated in place. The `ScholarCal.app` folder
 * itself stays (same folder on disk); only what is inside it is swapped. The
 * Dock's pinned icon is tied to that folder, so replacing the folder made the
 * Dock treat the updated app as a different one and show a second icon.
 */
export async function swapMacApp(sys, source, dest) {
  const staged = `${dest}.incoming`
  const backup = `${dest}.previous`
  const denied = error => (error?.code === 'EACCES' || error?.code === 'EPERM')
    ? new Error(`No permission to write ${dest}. Re-run with sudo or pass --dest ~/Applications/ScholarCal.app`) : error
  sys.fs.rmSync(staged, { recursive: true, force: true })
  try {
    await sys.exec('/usr/bin/ditto', [source, staged])
  } catch (error) {
    sys.fs.rmSync(staged, { recursive: true, force: true })
    throw denied(error)
  }
  sys.fs.rmSync(backup, { recursive: true, force: true })
  if (!sys.fs.existsSync(dest)) {
    try {
      sys.fs.renameSync(staged, dest)
    } catch (error) {
      sys.fs.rmSync(staged, { recursive: true, force: true })
      throw denied(error)
    }
    return
  }
  const moved = []
  const placed = []
  try {
    sys.fs.mkdirSync(backup)
    for (const name of sys.fs.readdirSync(dest)) {
      sys.fs.renameSync(path.join(dest, name), path.join(backup, name))
      moved.push(name)
    }
    for (const name of sys.fs.readdirSync(staged)) {
      sys.fs.renameSync(path.join(staged, name), path.join(dest, name))
      placed.push(name)
    }
  } catch (error) {
    // Put the previous app back exactly as it was.
    // The new app goes back to the staging folder whole, for the fallback below.
    for (const name of placed) sys.fs.renameSync(path.join(dest, name), path.join(staged, name))
    for (const name of moved) sys.fs.renameSync(path.join(backup, name), path.join(dest, name))
    sys.fs.rmSync(backup, { recursive: true, force: true })
    // The folder's contents cannot be moved (a bundle another account owns, or a
    // link to another volume): replace the whole folder instead, as before
    // DSK-014. The app still updates; only the Dock pin may need re-adding.
    try {
      sys.fs.renameSync(dest, backup)
      try {
        sys.fs.renameSync(staged, dest)
      } catch (inner) {
        sys.fs.renameSync(backup, dest)
        throw inner
      }
    } catch {
      sys.fs.rmSync(staged, { recursive: true, force: true })
      throw denied(error)
    }
  }
  sys.fs.rmSync(staged, { recursive: true, force: true })
  sys.fs.rmSync(backup, { recursive: true, force: true })
}

async function restart(sys, options) {
  const installs = await findInstalls(sys)
  const running = await listProcesses(sys)
  const app = options.dest || defaultDest(sys, installs)
  if (!sys.fs.existsSync(app)) { sys.error(`ScholarCal is not installed at ${app}`); return 1 }
  if (running.length && !(await quitApp(sys, app))) {
    sys.error('ScholarCal or its companion did not quit (perhaps saving a recording). Try again when it is done.')
    return 1
  }
  launch(sys, app)
  sys.log('ScholarCal restarted. The companion starts again once the app has signed you in.')
  return 0
}

async function devInstall(sys, options, repo) {
  const root = path.resolve(repo)
  const electronDir = path.join(root, 'electron')
  const companionDir = path.join(root, 'companion')
  if (!sys.fs.existsSync(path.join(electronDir, 'package.json')) || !sys.fs.existsSync(path.join(companionDir, 'main.js'))) {
    sys.error(`${root} is not a smartcalendar checkout (needs electron/ and companion/)`)
    return 1
  }
  const arch = options.arch || sys.arch
  const npm = sys.platform === 'win32' ? 'npm.cmd' : 'npm'
  const npx = sys.platform === 'win32' ? 'npx.cmd' : 'npx'
  const shellOpt = sys.platform === 'win32' ? { shell: true } : {}
  const dirs = options.companion ? [electronDir, companionDir] : [electronDir]
  for (const dir of dirs) {
    if (!options.skipNpmCi) {
      sys.log(`npm ci in ${dir}`)
      if (await sys.spawnWait(npm, ['ci'], { cwd: dir, ...shellOpt }) !== 0) return 1
    }
  }
  const platformFlag = sys.platform === 'darwin' ? '--mac' : sys.platform === 'win32' ? '--win' : '--linux'
  const builderArgs = ['electron-builder', '--dir', platformFlag, `--${arch}`, '--publish', 'never', '-c.mac.notarize=false']
  if (options.unsigned) builderArgs.push('-c.mac.identity=null')
  for (const dir of dirs) {
    sys.log(`electron-builder --dir in ${dir}`)
    if (await sys.spawnWait(npx, builderArgs, { cwd: dir, ...shellOpt }) !== 0) return 1
  }
  const built = path.join(electronDir, devBuildOutput({ platform: sys.platform, arch }))
  if (!sys.fs.existsSync(built)) { sys.error(`Build output not found at ${built}`); return 1 }
  if (sys.platform === 'darwin') {
    const dest = options.dest || '/Applications/ScholarCal.app'
    if (!(await quitApp(sys, dest))) { sys.error('Quit ScholarCal (and finish any recording) first.'); return 1 }
    await swapMacApp(sys, built, dest)
    sys.log(`Installed the development build at ${dest}`)
    await launchMacUpdated(sys, dest, { relaunch: !options.noRelaunch })
    return 0
  }
  if (sys.platform === 'win32') {
    // Kept apart from the NSIS install so the real app and its updater are untouched.
    const destDir = options.dest || path.win32.join(sys.env.LOCALAPPDATA || path.join(sys.home, 'AppData', 'Local'), 'Programs', 'ScholarCal-dev')
    const exe = path.win32.join(destDir, 'ScholarCal.exe')
    if (!(await quitApp(sys, exe))) { sys.error('Quit ScholarCal (and finish any recording) first.'); return 1 }
    sys.fs.rmSync(destDir, { recursive: true, force: true })
    sys.fs.cpSync(built, destDir, { recursive: true })
    sys.log(`Installed the development build at ${destDir}`)
    if (!options.noRelaunch) launch(sys, exe)
    return 0
  }
  sys.log(`Built ${built}; run it from there.`)
  return 0
}

/**
 * @param {string[]} argv
 * @param {any} [sys] injectable system access (tests pass fakes)
 */
export async function main(argv, sys = defaultSys()) {
  const parsed = parseArgs(argv, sys.env)
  if (parsed.error) { sys.error(parsed.error); sys.error('Run `scholarcal-desktop help` for usage.'); return 2 }
  const { command, positionals, options } = parsed
  try {
    switch (command) {
      case 'help': sys.log(HELP); return 0
      case 'version': sys.log(VERSION); return 0
      case 'status': return await status(sys, options)
      case 'update': return await update(sys, options)
      case 'restart': return await restart(sys, options)
      case 'dev-install': return await devInstall(sys, options, positionals[0])
    }
  } catch (error) {
    sys.error(`scholarcal-desktop ${command}: ${error?.message || error}`)
    return 1
  }
  return 2
}
