// In-app updates for the desktop shell (DSK-003).
//
// UI and web changes need nothing here: the window loads scholarcal.com. This
// module only replaces the native shell (electron/, the bundled companion's
// main process, entitlements, icons) when a new GitHub release is published.
//
//  - Checks GET <origin>/api/desktop/version on launch and every 6 hours.
//  - electron-updater downloads in the background from the server's generic
//    feed (<origin>/api/desktop/feed, backed by GitHub Releases); a small
//    non-blocking prompt offers "Update ready — Restart", and quitting installs
//    it while the companion is closed (see onBeforeQuit).
//  - Below the server's `minimum`, a blocking prompt: restart once downloaded,
//    or open this machine's installer when no in-place update is possible.
//  - Before installing, the bundled companion is asked to settle any recording
//    and quit (payload { quitForUpdate }), so the installer never kills it.
//  - The companion's "Restart to update" menu item (companion/updates.js)
//    talks to this module through <appData>/ScholarCal Updates/.
//
// macOS installs in place only for Developer ID signed + notarized builds
// (Squirrel.Mac verifies the signature); unsigned builds fall back to the
// "Download" prompt.
const path = require('node:path')
const fs = require('node:fs')
const policy = require('./updatePolicy')

const STATE_DIR_NAME = 'ScholarCal Updates'

function serverOrigin(app) {
  const start = process.env.ELECTRON_START_URL ||
    (app.isPackaged ? 'https://scholarcal.com/dashboard' : 'http://localhost:3001')
  return new URL(start).origin
}

function createUpdater(deps) {
  const {
    app, dialog, shell, getWindow, autoUpdater, spawn, net,
    fetchImpl = globalThis.fetch, platform = process.platform, env = process.env,
    argv = process.argv, now = () => Date.now(), setTimer = setInterval, log = () => {},
  } = deps
  const origin = deps.origin || serverOrigin(app)
  const canAuto = Boolean(autoUpdater) && policy.canAutoUpdate({ platform, isPackaged: app.isPackaged, env })
  const stateDir = path.join(app.getPath('appData'), STATE_DIR_NAME)
  const prompted = new Set()
  let release = null
  let status = 'unknown'
  let downloadedVersion = null
  let failed = false
  let installing = false
  let installOnReady = argv.includes('--scholarcal-update')
  let dialogOpen = false

  function writeState(extra) {
    try {
      fs.mkdirSync(stateDir, { recursive: true })
      fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify({
        current: app.getVersion(), latest: release?.latest ?? null, status,
        ready: Boolean(downloadedVersion), version: downloadedVersion, pid: process.pid, updatedAt: now(), ...extra,
      }))
    } catch (error) { log('update state not written', error) }
  }

  async function fetchRelease() {
    const url = `${origin}/api/desktop/version?current=${encodeURIComponent(app.getVersion())}`
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error('version check failed: ' + res.status)
    return res.json()
  }

  async function check() {
    try {
      release = await fetchRelease()
      status = policy.shellStatus(app.getVersion(), release)
    } catch (error) {
      log('version check failed', error)
    }
    if (canAuto && status !== 'current') {
      try { await autoUpdater.checkForUpdates() } catch (error) { onError(error) }
    }
    writeState()
    await prompt()
  }

  // The installer for this machine from the current release, not the /download
  // page (which can lag behind the latest release).
  function releasePage() {
    return policy.manualDownloadUrl(release, { platform, arch: deps.arch || process.arch }) || `${origin}/download`
  }

  async function prompt() {
    if (dialogOpen || installing) return
    const kind = policy.nextPrompt({ status, canAuto, downloadedVersion, failed, latest: release?.latest, prompted })
    if (kind === 'none') return
    const win = getWindow?.()
    const latest = release?.latest || downloadedVersion || ''
    dialogOpen = true
    try {
      if (kind === 'ready') {
        prompted.add('ready:' + downloadedVersion)
        // No parent window: a free-standing, non-blocking prompt.
        const { response } = await dialog.showMessageBox({
          type: 'info', title: 'ScholarCal', message: 'Update ready — Restart',
          detail: `ScholarCal ${downloadedVersion} has been downloaded. Restart to finish (the companion saves any recording in progress and restarts too), or it installs the next time you quit while the companion is closed.`,
          buttons: ['Restart', 'Later'], defaultId: 0, cancelId: 1, noLink: true,
        })
        if (response === 0) await install()
      } else if (kind === 'download') {
        prompted.add('download:' + latest)
        const { response } = await dialog.showMessageBox({
          type: 'info', title: 'ScholarCal', message: `ScholarCal ${latest} is available`,
          detail: 'This copy cannot update itself. Download the new version to install it.',
          buttons: ['Download', 'Later'], defaultId: 0, cancelId: 1, noLink: true,
        })
        if (response === 0) await shell.openExternal(releasePage())
      } else {
        await requiredPrompt(kind, win, latest)
      }
    } finally {
      dialogOpen = false
    }
  }

  async function requiredPrompt(kind, win, latest) {
    const options = {
      type: 'warning', title: 'ScholarCal', noLink: true,
      message: 'ScholarCal needs to update',
      detail: `This version (${app.getVersion()}) is no longer supported. Version ${latest} is required.`,
    }
    if (kind === 'required-wait') {
      prompted.add('required-wait:' + latest)
      installOnReady = true
      const { response } = await showBlocking(win, {
        ...options, detail: options.detail + ' It is downloading now; ScholarCal restarts when it is ready.',
        buttons: ['OK', 'Download manually', 'Quit'], defaultId: 0, cancelId: 0,
      })
      if (response === 1) await shell.openExternal(releasePage())
      if (response === 2) app.quit()
      return
    }
    if (kind === 'required-restart') {
      const { response } = await showBlocking(win, { ...options, buttons: ['Restart and update', 'Quit'], defaultId: 0, cancelId: 0 })
      if (response === 0) await install()
      else app.quit()
      return
    }
    const { response } = await showBlocking(win, { ...options, buttons: ['Download', 'Quit'], defaultId: 0, cancelId: 0 })
    if (response === 0) await shell.openExternal(releasePage())
    app.quit()
  }

  function showBlocking(win, options) {
    return win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)
  }

  function onError(error) {
    log('auto update failed', error)
    // Squirrel.Mac validates the download only after 'update-downloaded', so a
    // signature failure arrives here: the update is not installable after all.
    failed = true
    downloadedVersion = null
    installing = false
    writeState()
    void prompt()
  }

  // The bundled companion runs from the same executable and listens on its
  // handoff socket while alive.
  function companionSocket() {
    if (!['darwin', 'win32'].includes(platform)) return null
    const profile = path.join(app.getPath('appData'), 'ScholarCal Companion')
    if (!fs.existsSync(profile)) return null
    try {
      const handoff = require(app.isPackaged
        ? path.join(deps.resourcesPath || process.resourcesPath, 'companion', 'handoff.js')
        : path.join(__dirname, '..', 'companion', 'handoff.js'))
      return handoff.handoffSocketPath(profile, platform)
    } catch { return null }
  }

  async function companionRunning() {
    const socketPath = companionSocket()
    return Boolean(socketPath) && reachable(socketPath)
  }

  // Ask the companion to settle any recording (it stops and saves it) and quit,
  // then wait until its handoff socket stops answering.
  async function quitCompanion({ timeoutMs = 10 * 60_000, pollMs = 1000 } = {}) {
    const socketPath = companionSocket()
    if (!socketPath || !(await reachable(socketPath))) return true
    try {
      const child = spawn(process.execPath, policy.companionLaunchArgs({ isPackaged: app.isPackaged, dirname: __dirname, join: path.join }), {
        detached: true, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true,
        env: { ...env, COMPANION_SERVER_URL: origin },
      })
      child.once('error', () => {})
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify({ quitForUpdate: true, issuedAt: now() }) + '\n')
      child.unref()
    } catch { return false }
    const deadline = now() + timeoutMs
    while (now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, pollMs))
      if (!(await reachable(socketPath))) return true
    }
    return false
  }

  function reachable(socketPath) {
    return new Promise(resolve => {
      const socket = net.connect(socketPath)
      const done = value => { socket.destroy(); resolve(value) }
      socket.once('connect', () => done(true))
      socket.once('error', () => done(false))
      setTimeout(() => done(false), 2000).unref?.()
    })
  }

  let relaunchAfter = true
  async function install({ relaunch = true } = {}) {
    if (installing || !downloadedVersion) return
    installing = true
    relaunchAfter = relaunch
    const companionClosed = await quitCompanion()
    if (!companionClosed) {
      installing = false
      await dialog.showMessageBox({
        type: 'info', title: 'ScholarCal', message: 'Finish your recording first',
        detail: 'The companion is still saving a recording. Restart to update once it is done.', buttons: ['OK'],
      })
      return
    }
    writeState({ ready: false, installing: true })
    // isSilent: Windows runs the NSIS installer without UI; isForceRunAfter relaunches.
    // MacUpdater ignores both arguments and relaunches per autoRunAppAfterInstall,
    // so set it too: a quit-time install must leave ScholarCal closed on macOS.
    autoUpdater.autoRunAppAfterInstall = relaunchAfter
    autoUpdater.quitAndInstall(true, relaunchAfter)
  }

  // "Installs the next time you quit". electron-updater's own quit-time install
  // would skip the companion handshake (and the NSIS installer kills processes
  // that share ScholarCal.exe), so it is off and quitting goes through here.
  // Closing the desktop app must never stop a companion that keeps running on
  // its own (it may be recording): with the companion up, the update waits for
  // the next launch or an explicit Restart.
  let quitWithoutInstall = false
  function onBeforeQuit(event) {
    if (!canAuto || !downloadedVersion || installing || quitWithoutInstall) return
    event.preventDefault()
    void (async () => {
      if (!(await companionRunning())) await install({ relaunch: false })
      if (!installing) { quitWithoutInstall = true; app.quit() }
    })()
  }

  // Requests from the companion's "Restart to update" menu item.
  function pollRequests() {
    const file = path.join(stateDir, 'request.json')
    let request
    try { request = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return }
    try { fs.unlinkSync(file) } catch {}
    if (!policy.isFreshRequest(request, now())) return
    if (downloadedVersion) void install()
    else { installOnReady = true; void check() }
  }

  function start() {
    if (canAuto) {
      autoUpdater.autoDownload = true
      autoUpdater.autoInstallOnAppQuit = false // see onBeforeQuit
      app.on?.('before-quit', onBeforeQuit)
      autoUpdater.setFeedURL({ provider: 'generic', url: `${origin}/api/desktop/feed` })
      autoUpdater.on('error', onError)
      autoUpdater.on('update-downloaded', info => {
        downloadedVersion = info?.version || release?.latest || 'new'
        failed = false
        writeState()
        if (installOnReady) void install()
        else void prompt()
      })
    }
    void check()
    const timer = setTimer(() => { void check() }, policy.CHECK_INTERVAL_MS)
    timer?.unref?.()
    const requests = setTimer(pollRequests, 15_000)
    requests?.unref?.()
    return { check, install, quitCompanion, pollRequests, onBeforeQuit, state: () => ({ status, downloadedVersion, failed, installing, release }) }
  }

  return { start }
}

/** One-line hook for electron/main.js. Never throws: updates are best-effort. */
function startUpdater({ getWindow } = {}) {
  if (process.windowsStore) return null
  try {
    const { app, dialog, shell } = require('electron')
    // Development runs (npm start) never self-update; opt in with SCHOLARCAL_UPDATER=1.
    if (!app.isPackaged && process.env.SCHOLARCAL_UPDATER !== '1') return null
    let autoUpdater = null
    try { autoUpdater = require('electron-updater').autoUpdater } catch { /* dependency missing: check-and-prompt only */ }
    return createUpdater({
      app, dialog, shell, getWindow, autoUpdater,
      spawn: require('node:child_process').spawn, net: require('node:net'),
    }).start()
  } catch (error) {
    console.error('ScholarCal updater disabled:', error)
    return null
  }
}

module.exports = { createUpdater, startUpdater, serverOrigin, STATE_DIR_NAME }
