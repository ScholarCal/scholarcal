'use strict'

/**
 * DSK-011: on the Mac, OAuth sign-in runs in the person's own browser.
 *
 * Electron windows cannot use the Mac's platform passkey, so Google's
 * "Complete sign-in using your passkey" (Touch ID) step never finished inside
 * the app. The page asks the shell (preload `scholarcal.signInExternally`) to
 * open the provider's sign-in page in Safari/Chrome instead. The browser ends on
 * scholarcal.com/auth/callback?handoff=desktop, which sends the result back as
 * `scholarcal-desktop://auth/callback?code=...`. The shell then loads the normal
 * /auth/callback in its own window, where the PKCE code verifier cookie lives,
 * and the code is exchanged there.
 *
 * Mirrors `lib/auth/desktopSignIn.ts` (the web half).
 */

const PROTOCOL = 'scholarcal-desktop'
const FORWARDED_PARAMS = ['code', 'returnTo', 'provider', 'error', 'error_code', 'error_description']
// A returning link is only honoured shortly after this app opened sign-in.
const PENDING_SIGN_IN_MS = 15 * 60 * 1000

/**
 * A same-origin path only: no scheme, no `//` or backslash, no whitespace or
 * control characters (URL parsers strip tabs/newlines, which can turn
 * `/\t/evil.example` into `//evil.example`).
 */
function isStrictRelativePath(value) {
  return typeof value === 'string' && /^\/(?![\/\\])[^\s\\\u0000-\u001f\u007f]*$/.test(value)
}

/** Only a Supabase OAuth authorize page may be opened in the browser. */
function isSignInPageUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.pathname === '/auth/v1/authorize' && !url.username && !url.password
  } catch {
    return false
  }
}

/** The forwarded OAuth result from a `scholarcal-desktop://auth/callback` link, or null. */
function parseAuthCallbackLink(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== `${PROTOCOL}:` || url.hostname !== 'auth' || url.pathname !== '/callback') return null
  const params = new URLSearchParams()
  for (const name of FORWARDED_PARAMS) {
    const v = url.searchParams.get(name)
    if (!v) continue
    if (name === 'returnTo' && !isStrictRelativePath(v)) continue
    params.set(name, v)
  }
  if (!params.get('code') && !params.get('error')) return null
  return params
}

/** Where the app window finishes sign-in: the regular callback on the app's own origin. */
function appCallbackUrl(appOrigin, params) {
  const url = new URL('/auth/callback', appOrigin)
  for (const [name, value] of params) url.searchParams.set(name, value)
  return url.toString()
}

class ExternalSignIn {
  /**
   * @param {object} deps
   * @param {string} deps.appOrigin  origin of the hosted app the window loads
   * @param {(url: string) => Promise<void>} deps.openExternal  shell.openExternal
   * @param {() => any} deps.getWindow  the main window, or null when closed
   * @param {(url: string) => void} deps.openWindowAt  create the main window on a URL
   * @param {() => boolean} deps.isReady  app.isReady
   */
  constructor({ appOrigin, openExternal, getWindow, openWindowAt, isReady, canReceive = () => true, now = Date.now }) {
    this.appOrigin = appOrigin
    this.canReceive = canReceive
    this.now = now
    this.signInStartedAt = null
    this.openExternal = openExternal
    this.getWindow = getWindow
    this.openWindowAt = openWindowAt
    this.isReady = isReady
    this.pendingUrl = null
  }

  /** IPC: open the provider's sign-in page in the browser. Resolves true when opened. */
  async open(senderUrl, signInUrl) {
    // Without the link scheme (e.g. an unpackaged dev run) the browser could
    // never hand the result back, so the page signs in in the window instead.
    if (!this.canReceive()) return false
    if (!this.isTrustedSender(senderUrl) || !isSignInPageUrl(signInUrl)) return false
    try {
      await this.openExternal(signInUrl)
      this.signInStartedAt = this.now()
      return true
    } catch {
      return false
    }
  }

  isTrustedSender(senderUrl) {
    try {
      return new URL(senderUrl).origin === this.appOrigin
    } catch {
      return false
    }
  }

  /** An app link arrived (macOS `open-url`). Returns true when it was a sign-in result. */
  receive(link) {
    const params = parseAuthCallbackLink(link)
    if (!params) return false
    // Only a sign-in this app started: an unsolicited link is swallowed, not loaded.
    const started = this.signInStartedAt
    if (started === null || this.now() - started > PENDING_SIGN_IN_MS) return true
    // Only a code ends the attempt. An error (say, a cancelled first tab after
    // the person retried) is shown but must not swallow the retry's result.
    if (params.get('code')) this.signInStartedAt = null
    const target = appCallbackUrl(this.appOrigin, params)
    const win = this.getWindow()
    if (win && !win.isDestroyed()) {
      win.loadURL(target)
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    } else if (this.isReady()) {
      this.openWindowAt(target)
    } else {
      // Cold start from the link: the window opens on it once the app is ready.
      this.pendingUrl = target
    }
    return true
  }

  /** The URL a newly created window should load instead of the start page, once. */
  takePendingUrl() {
    const url = this.pendingUrl
    this.pendingUrl = null
    return url
  }
}

/**
 * Wire the browser sign-in handoff into the Electron app. macOS only; other
 * platforms keep signing in inside the window. Call before `app` is ready so a
 * link that launches the app is not missed.
 */
function registerExternalSignIn({ app, ipcMain, shell, appOrigin, getWindow, openWindowAt, platform = process.platform }) {
  if (platform !== 'darwin') return null
  const handoff = new ExternalSignIn({
    appOrigin,
    openExternal: url => shell.openExternal(url),
    getWindow,
    openWindowAt,
    isReady: () => app.isReady(),
  })

  let registered = false
  try {
    registered = app.isDefaultProtocolClient(PROTOCOL) || app.setAsDefaultProtocolClient(PROTOCOL) === true
  } catch { /* packaged builds also declare it in Info.plist */ }
  // Packaged builds declare the scheme in Info.plist (electron-builder
  // `protocols`); the stock Electron bundle used by `npm start` cannot.
  handoff.canReceive = () => app.isPackaged === true || registered

  app.on('open-url', (event, link) => {
    if (handoff.receive(link)) event.preventDefault()
  })

  ipcMain.handle('auth:open-external', (event, url) => {
    const win = getWindow()
    if (!win || event.sender !== win.webContents) return false
    return handoff.open(event.senderFrame?.url ?? event.sender.getURL(), url)
  })

  return handoff
}

module.exports = { PENDING_SIGN_IN_MS, PROTOCOL, ExternalSignIn, appCallbackUrl, isSignInPageUrl, isStrictRelativePath, parseAuthCallbackLink, registerExternalSignIn }
