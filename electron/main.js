const { app, BrowserWindow, Menu, ipcMain, nativeTheme, powerSaveBlocker, session, shell, systemPreferences } = require('electron')
const path = require('path')
const macWindowChrome = require('./macWindowChrome')
const { registerExternalSignIn } = require('./externalSignIn')
const { claimSingleInstance } = require('./singleInstance')
const linuxWindowChrome = require('./linuxWindowChrome')
const { WindowTheme } = require('./windowTheme')

const appIcon = path.join(__dirname, 'build', 'icon.png')

// Packaged builds load the hosted app; dev loads localhost. Override with
// ELECTRON_START_URL when testing a packaged build against a local server.
const startUrl =
  process.env.ELECTRON_START_URL ||
  (app.isPackaged ? 'https://scholarcal.com/dashboard' : 'http://localhost:3001')

let mainWindow = null

// DSK-011: Mac sign-in runs in the browser so Touch ID passkeys work. Registered
// before ready so a sign-in link that launches the app is not missed.
const externalSignIn = registerExternalSignIn({
  app,
  ipcMain,
  shell,
  appOrigin: new URL(startUrl).origin,
  getWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
  openWindowAt: url => createWindow(url),
})

ipcMain.handle('wallet:open', async (event, chain, ticket) => {
  const origin = new URL(startUrl).origin
  if (!mainWindow || event.sender !== mainWindow.webContents ||
      event.senderFrame !== mainWindow.webContents.mainFrame ||
      new URL(event.senderFrame.url).origin !== origin ||
      !['ethereum', 'solana'].includes(chain) || !/^[a-f0-9-]{36}$/.test(ticket)) return false
  await shell.openExternal(origin + '/auth/wallet#' + chain + '/' + ticket)
  return true
})

function createWindow(initialUrl = externalSignIn?.takePendingUrl() ?? null) {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    // 1024 keeps the web app's desktop top bar (lg breakpoint) on screen; on
    // macOS it is also the window's drag handle (DSK-010).
    minWidth: 1024,
    minHeight: 700,
    icon: appIcon, // taskbar / app-tray icon (Windows/Linux; mac uses the bundle icns)
    // DSK-010: on macOS there is no separate title bar strip. The window
    // buttons float over the page's top bar, and macWindowChrome makes that bar
    // (plus a thin strip on every page) draggable so the window still moves.
    // DSK-015: on Linux ScholarCal draws its own title bar buttons so they can
    // follow the app's Light/Dark setting. Windows keeps its native title bar.
    ...(process.platform === 'darwin' ? macWindowChrome.windowOptions()
      : process.platform === 'linux' ? linuxWindowChrome.windowOptions()
      : { titleBarStyle: 'default' }),
    movable: true,
    resizable: true,
    backgroundColor: '#09090b', // match premium dark background
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow = win
  win.on('closed', () => { if (mainWindow === win) mainWindow = null })

  if (process.platform === 'darwin') macWindowChrome.attachMacWindowChrome(win)
  if (process.platform === 'linux') linuxWindowChrome.attachLinuxWindowChrome(win)

  // Dock icon on macOS during development only. Packaged builds use the bundle
  // icon, which macOS draws like the pinned Dock icon (DSK-013).
  if (process.platform === 'darwin' && app.dock && !app.isPackaged) {
    try { app.dock.setIcon(appIcon) } catch { /* non-fatal */ }
  }

  // DSK-015: the window (and the title bar strip on Windows/Linux) follows the
  // app's own Light/Dark setting.
  new WindowTheme({ platform: process.platform, nativeTheme, ipcMain, appOrigin: new URL(startUrl).origin }).attach(win)
  const companion = require('./launchCompanion').registerCompanionLauncher(win, startUrl)
  win.loadURL(initialUrl || startUrl)

  grantMediaPermissions(win.webContents.session, startUrl)

  // Setup basic application menu
  const template = [
    {
      label: 'Application',
      submenu: [
        { label: 'About ScholarCal', selector: 'orderFrontStandardAboutPanel:' },
        ...(companion ? [{ label: 'Open ScholarCal companion', click: () => companion.open() }] : []),
        { type: 'separator' },
        { label: 'Quit', accelerator: 'Command+Q', click: () => { app.quit() } }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', selector: 'undo:' },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', selector: 'redo:' },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', selector: 'cut:' },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', selector: 'copy:' },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', selector: 'paste:' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', selector: 'selectAll:' }
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}


/**
 * Let the hosted app reach the microphone.
 *
 * Two separate gates have to open, and neither of them fails loudly.
 *
 * Electron denies a renderer's media permission request unless the app answers
 * it, so without a handler `getUserMedia` is refused. Underneath that, macOS
 * gates audio input on the `com.apple.security.device.audio-input` entitlement
 * whenever the hardened runtime is on — and when that entitlement is missing the
 * call does not throw at all. The promise resolves, the track is live, the
 * container reports the right duration, and every sample is zero.
 *
 * That is what the 1.0.0 build signed 2026-07-27 did. It carried
 * NSMicrophoneUsageDescription but not the entitlement, so it appeared in System
 * Settings > Privacy & Security > Microphone and could be switched on while
 * recording nothing. Meeting recordings made through it captured silence from
 * 2026-08-03 onward and reported no transcript.
 *
 * Only scholarcal.com and a local dev server may ask. The window loads a remote
 * page, so a blanket grant would hand the microphone to anything that page
 * navigated to.
 */
function grantMediaPermissions(targetSession, startUrl) {
  const allowedOrigins = new Set(['https://scholarcal.com', 'https://www.scholarcal.com'])
  try {
    allowedOrigins.add(new URL(startUrl).origin)
  } catch { /* startUrl is validated by loadURL */ }

  const MEDIA_PERMISSIONS = new Set(['media', 'audioCapture', 'videoCapture', 'display-capture'])

  const isAllowed = (requestingUrl, permission) => {
    if (!MEDIA_PERMISSIONS.has(permission)) return false
    try {
      return allowedOrigins.has(new URL(requestingUrl).origin)
    } catch {
      return false
    }
  }

  targetSession.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(isAllowed(webContents?.getURL?.() ?? '', permission))
  })

  // Chromium consults this synchronously in places the request handler never
  // reaches; without it a permission can read as denied even after being granted.
  targetSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) =>
    isAllowed(requestingOrigin, permission))
}

/**
 * Keep the app running while a meeting is being recorded.
 *
 * The renderer used to hold a capture only while its page was on screen, so
 * suspension was somebody else's problem. It is not any more: a recording now
 * continues while the user works in another part of the app, or with the window
 * behind something else — and macOS App Nap will throttle a backgrounded
 * renderer's timers, which is enough to stretch a 60-second audio chunk past
 * the 90-second bound the server rejects.
 *
 * `prevent-app-suspension` is the weaker of the two blockers: the display may
 * still sleep, which is correct — recording a lecture should not hold a laptop
 * screen on for two hours.
 *
 * Counted rather than boolean, so two overlapping starts cannot have the first
 * stop release the block out from under the second.
 */
function registerRecordingPowerBlocker() {
  let activeCaptures = 0
  let blockerId = null

  ipcMain.on('recording:begin', () => {
    activeCaptures += 1
    if (blockerId === null) {
      try {
        blockerId = powerSaveBlocker.start('prevent-app-suspension')
      } catch {
        // Non-fatal: the recording still runs, it is merely suspendable.
        blockerId = null
      }
    }
  })

  ipcMain.on('recording:end', () => {
    activeCaptures = Math.max(0, activeCaptures - 1)
    if (activeCaptures === 0 && blockerId !== null) {
      try { powerSaveBlocker.stop(blockerId) } catch { /* already released */ }
      blockerId = null
    }
  })
}

/**
 * Ask macOS for microphone access at launch.
 *
 * Prompting here rather than at the first recording means the system dialog
 * appears while the user is looking at the app, not mid-lecture. Returns without
 * throwing on older macOS versions where the API is unavailable.
 */
async function requestMacMicrophoneAccess() {
  if (process.platform !== 'darwin') return
  try {
    if (systemPreferences.getMediaAccessStatus('microphone') === 'not-determined') {
      await systemPreferences.askForMediaAccess('microphone')
    }
  } catch { /* non-fatal: the renderer prompt still applies */ }
}

// DSK-012: a second launch (e.g. from the menu-bar companion) brings this
// process's window forward instead of starting another app.
const primaryInstance = claimSingleInstance({ app, showWindow: () => showMainWindow() })

function showMainWindow() {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
  if (!win) { createWindow(); return }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

app.whenReady().then(async () => {
  if (!primaryInstance) return
  registerRecordingPowerBlocker()
  await requestMacMicrophoneAccess()
  createWindow()
  // DSK-003: in-app shell updates (electron/updater.js).
  require('./updater').startUpdater({ getWindow: () => BrowserWindow.getAllWindows()[0] })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
