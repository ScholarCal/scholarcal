const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, nativeImage, powerSaveBlocker, session, shell, Tray } = require('electron')
const path = require('node:path')
const { attachCompanion } = require('./controller')
const { desktopAppPath, isSignedOutNavigation } = require('./reconnect')
const { LockedTray, PlanLock } = require('./locked-tray')
const { exchangeWithDesktop, handoffSocketPath, handoffToRunningCompanion, lineReader, serveHandoff } = require('./handoff')
const { hideFromDock, launchDesktopWindow, reopenAction } = require('./reopen')
const agents = require('./agents')
const { skipStoreLoginLaunch } = require('./store-login')

const origin = new URL(process.env.COMPANION_SERVER_URL ||
  (app.isPackaged ? 'https://scholarcal.com' : 'http://localhost:3001')).origin
app.setName('ScholarCal Companion')
// DSK-013: no Dock icon for the menu-bar robot, from the first moment.
hideFromDock(app)
app.whenReady().then(() => hideFromDock(app)).catch(() => {})
const profile = path.join(app.getPath('appData'), 'ScholarCal Companion')
require('node:fs').mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
let host
let companion
// A login launch has no handoff; the account its saved session belongs to is
// remembered beside that session (written only after this process redeemed a
// handoff code), so a desktop pair for the same account is answered 'skip'
// instead of stopping a recording started since login.
const atLoginLaunch = process.argv.includes('--at-login')
const accountFile = path.join(profile, 'account')
function rememberAccount(id) {
  currentAccount = id
  try {
    if (id) require('node:fs').writeFileSync(accountFile, id)
    else require('node:fs').rmSync(accountFile, { force: true })
  } catch { /* best effort */ }
}
function openDesktopApp() {
  // DSK-012: on a Mac install the companion is ScholarCal.app itself, so
  // opening the bundle would only reopen this process. Start the window app.
  if (reopenAction({ packaged: app.isPackaged, platform: process.platform, argv: process.argv }) === 'desktop-window') {
    launchDesktopWindow({ spawn: require('node:child_process').spawn, execPath: process.execPath })
    return
  }
  const desktop = desktopAppPath(process.platform, require('node:fs').existsSync, process.env)
  if (desktop) void shell.openPath(desktop)
  else void shell.openExternal(origin + '/dashboard')
}
// CMP-027: a Free account keeps a greyed robot in the menu bar and nothing else.
const planLock = new PlanLock({ fs: require('node:fs'), profile })
const lockedTray = new LockedTray({
  Tray, Menu, nativeImage,
  onUpgrade: () => void shell.openExternal(origin + '/pricing'),
  onOpenApp: openDesktopApp,
  onQuit: () => app.quit(),
})
let currentAccount
if (atLoginLaunch) {
  try { currentAccount = require('node:fs').readFileSync(accountFile, 'utf8').trim() || undefined } catch {}
}
let queue = Promise.resolve()
let latestLaunch = 0
function enqueue(payload) {
  queue = queue.then(() => apply(payload)).catch(() => {
    // A consumed/expired proof can be retried from the desktop.
    host?.show()
  })
}
async function apply(payload) {
  await app.whenReady()
  app.dock?.hide()
  if (payload.issuedAt && payload.issuedAt < latestLaunch) return
  latestLaunch = payload.issuedAt || latestLaunch
  // DEV-023: the desktop app signed in here and offers to add this computer
  // to the owner's machines (any plan). Nothing else in this payload.
  if (typeof payload?.enroll === 'string') {
    if (planLock.locked && !host) lockedTray.show()
    await agents.offer({ code: payload.enroll, userId: payload.userId })
    return
  }
  const store = session.defaultSession
  if (payload?.disconnect) {
    await companion?.finishRecording()
    await store.clearStorageData()
    rememberAccount(undefined)
    planLock.set(false)
    lockedTray.hide()
    app.quit()
    return
  }
  // CMP-027: signed in to the desktop app on Free. Show the greyed robot only.
  if (payload?.locked) {
    await companion?.finishRecording()
    await store.clearStorageData()
    rememberAccount(undefined)
    planLock.set(true)
    lockedTray.show()
    if (host && !host.isDestroyed()) host.destroy()
    host = companion = undefined
    return
  }
  // DSK-003: the desktop app is about to install an update. Settle any recording, then quit.
  if (payload?.quitForUpdate) { await companion?.finishRecording(); app.quit(); return }
  if (payload?.code) {
    if (connectedTo(payload.userId)) return
    await companion?.finishRecording()
    // Sec- headers cannot be set by page scripts, so only this process (not a
    // script in a ScholarCal page) can redeem the code, and only with the
    // PKCE verifier generated in this process.
    const res = await store.fetch(origin + '/api/companion/session', {
      method: 'PUT', credentials: 'include',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-ScholarCal-Companion': '1' },
      body: JSON.stringify({ code: payload.code, verifier: payload.verifier }),
    })
    if (!res.ok) {
      await store.clearStorageData()
      rememberAccount(undefined)
    } else {
      rememberAccount(payload.userId)
      planLock.set(false)
      lockedTray.hide()
    }
  }
  // A login launch (or a nudge) for an account on Free: stay greyed out.
  if (!payload?.code && planLock.locked) { lockedTray.show(); return }
  if (host) {
    if (payload?.code) await host.loadURL(origin + '/companion')
    else if (companion) companion.open()
    else { host.show(); host.focus() }
    return
  }
  createHost()
  // CMP-007: "Open ScholarCal companion" from the desktop app's menu.
  if (payload?.open) companion?.open()
}

function createHost() {
  // CMP-008: a compact panel that opens under the menu-bar robot. Without
  // window buttons it reads as a popover (and tiling managers leave it alone).
  host = new BrowserWindow({
    // A login launch stays out of sight; the robot appears in the menu bar.
    title: 'ScholarCal Companion', show: !currentAccount && !process.argv.includes('--at-login'), width: 340, height: 420,
    frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, backgroundColor: '#0b1020', roundedCorners: true,
    webPreferences: { preload: path.join(__dirname, 'host-preload.js'), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', sandbox: true },
  })
  const contents = host.webContents
  // The host only ever shows the ScholarCal companion page. Links that open a
  // window go to the system browser (https only); nothing navigates the host
  // away from the app origin.
  contents.setWindowOpenHandler(({ url }) => {
    try { if (new URL(url).protocol === 'https:') void shell.openExternal(url) } catch {}
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    let target
    try { target = new URL(url).origin } catch {}
    if (target !== origin) event.preventDefault()
  })
  // CMP-012: a missing or expired session redirects /companion to the web
  // sign-in page. The panel shows a compact Reconnect state instead (when the
  // user next opens it), and the account is forgotten so the desktop's next
  // handoff is not answered with 'skip'. Before this, a companion whose own
  // session had expired stayed on the sign-in page for good: the desktop only
  // re-paired on an account change, and the companion skipped same-account pairs.
  const reconnectPage = path.join(__dirname, 'reconnect.html')
  function showReconnect() {
    rememberAccount(undefined)
    // Opened by the user later from the tray; before the tray exists (a
    // redirect during startup) nothing else could open it, so show it now.
    // CMP-026: a login launch has the standby robot to open it from, so it
    // waits for a click instead of popping up at login.
    void host.loadFile(reconnectPage).then(() => {
      if (atLoginLaunch) return
      if (!companion?.ready?.() && !host.isDestroyed() && !host.isVisible()) host.showInactive()
    }).catch(() => {})
  }
  const signedOut = (_event, url) => { if (isSignedOutNavigation(url, origin)) showReconnect() }
  contents.on('did-navigate', signedOut)
  contents.on('did-navigate-in-page', signedOut)
  ipcMain.on('companion:reconnect', (event, action, height) => {
    if (event.sender !== contents || !contents.getURL().startsWith('file:')) return
    if (action === 'resize' && Number.isFinite(height)) host.setContentSize(340, Math.round(Math.min(560, Math.max(96, height))))
    else if (action === 'open') openDesktopApp()
    // The standby robot stays in the menu bar; its Quit is the way out.
    else if (action === 'close') host.hide()
  })
  const allowed = (url, permission) => {
    try { return new URL(url).origin === origin && ['media', 'audioCapture', 'display-capture'].includes(permission) }
    catch { return false }
  }
  contents.session.setPermissionRequestHandler((wc, perm, callback, details) => {
    callback(wc === contents && allowed(details.requestingUrl, perm))
  })
  contents.session.setPermissionCheckHandler((wc, perm, url) => wc === contents && allowed(url, perm))
  // The recorder discards video and mixes the selected computer audio with the mic.
  // Windows has no system picker, so loopback audio is granted only to the
  // recording the user just confirmed from the tray; any other request is denied.
  contents.session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (request.frame !== contents.mainFrame || !allowed(request.securityOrigin, 'display-capture')) return callback({})
    try {
      if (process.platform !== 'win32' || !companion?.consumeCaptureGrant()) return callback({})
      const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      callback(screens[0] ? { video: screens[0], audio: 'loopback' } : {})
    } catch { callback({}) }
  }, { useSystemPicker: true })
  let blocker
  function release() {
    if (blocker !== undefined) powerSaveBlocker.stop(blocker)
    blocker = undefined
  }
  ipcMain.on('recording:begin', event => {
    if (event.sender === contents && event.senderFrame === contents.mainFrame &&
        allowed(contents.getURL(), 'media') && blocker === undefined) {
      blocker = powerSaveBlocker.start('prevent-app-suspension')
    }
  })
  ipcMain.on('recording:end', event => { if (event.sender === contents) release() })
  contents.on('render-process-gone', release)
  host.on('closed', release)
  companion = attachCompanion(host, origin)
  host.loadURL(origin + '/companion')
  contents.on('did-fail-load', async (_event, code, _reason, _url, mainFrame) => {
    if (!mainFrame || code === -3) return
    const result = await dialog.showMessageBox({ message: 'ScholarCal Companion could not connect.', buttons: ['Retry', 'Quit'] })
    if (result.response === 0) host.loadURL(origin + '/companion')
    else app.quit()
  })
}

// A pair launch asks the running companion to get ready for an account. It
// answers 'skip' when already signed in to it; otherwise it first settles any
// recording (save, retry or explicit discard), so the code minted afterwards
// is redeemed well inside its 60-second lifetime.
const recordingActive = () => Boolean(companion?.recordingActive?.())
// Already connected to this account: the paid robot is up, or a recording must
// be protected. Not while the robot is on standby (a lost session, or the plan
// dropped to Free): then a fresh handoff is accepted AND its code redeemed, so
// the server's answer decides. prepareHandoff and apply use this same rule.
const connectedTo = userId => currentAccount === userId && Boolean(host) && (Boolean(companion?.ready?.()) || recordingActive())
async function prepareHandoff(userId) {
  await queue
  if (connectedTo(userId)) return 'skip'
  await companion?.finishRecording()
  return 'ready'
}

async function start() {
  let payload = {}
  let next
  const write = line => process.stdout.write(line)
  // CMP-026: a login launch has no desktop app on the other end of stdin.
  const atLogin = process.argv.includes('--at-login')
  // DSK-017: a Store startup task while no account is signed in starts nothing.
  if (skipStoreLoginLaunch({ argv: process.argv, windowsStore: process.windowsStore, profile, existsSync: require('node:fs').existsSync })) {
    app.quit()
    return
  }
  if (!atLogin && (process.argv.includes('--scholarcal-companion') || process.argv.includes('--from-scholarcal'))) {
    // process.stdin never delivers piped data to an Electron main process on
    // Windows; reading descriptor 0 directly works on both platforms.
    next = lineReader(require('node:fs').createReadStream(null, { fd: 0 }))
    const first = await next(15_000)
    if (first === null) throw new Error('Invalid launch payload')
    payload = JSON.parse(first)
  }
  const socketPath = handoffSocketPath(profile)
  const primary = app.requestSingleInstanceLock(payload?.pair ? { pair: true } : payload)
  if (payload?.pair) {
    // Sign-in handoff: the verifier never leaves this process until it is
    // presented to the server together with the desktop-issued code.
    const request = { userId: payload.userId, issuedAt: payload.issuedAt }
    if (!primary) {
      await handoffToRunningCompanion({ net: require('node:net'), socketPath, ...request, next, write })
      app.quit()
      return
    }
    payload = await exchangeWithDesktop(request, next, write)
  }
  if (!primary) { app.quit(); return }
  serveHandoff({ net: require('node:net'), socketPath, prepare: prepareHandoff, deliver: enqueue })
  require('./updates').start({ app }) // DSK-004: "Restart to update" menu state
  app.on('second-instance', (_event, _argv, _cwd, data) => { if (!data?.pair) enqueue(data) })
  // DSK-012: opening ScholarCal from Spotlight, Finder or the Dock reopens this
  // process on a Mac install; that means the main window, not the dropdown.
  app.on('activate', () => {
    hideFromDock(app)
    if (reopenAction({ packaged: app.isPackaged, platform: process.platform, argv: process.argv }) === 'desktop-window') openDesktopApp()
    else host?.show()
  })
  // The greyed Free robot has no window and must not quit with the last one.
  app.on('window-all-closed', () => { if (!lockedTray.shown) app.quit() })
  enqueue(payload)
  // DEV-025: this computer's place in the owner's machines and the agent
  // connection every chat here shares. Independent of the plan and the panel.
  app.whenReady()
    .then(() => agents.install(new agents.AgentMachine({ electron: require('electron'), profile, origin, openDesktopApp, signedInAs: () => currentAccount })).start())
    .catch(() => {})
}
start().catch(() => app.quit())
