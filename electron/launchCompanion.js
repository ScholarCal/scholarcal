const { app, ipcMain } = require('electron')
const { spawn } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')

const { companionLoginItem } = require('./companionAtLogin')

const REPAIR_INTERVAL_MS = 2 * 60_000

function registerCompanionLauncher(win, startUrl) {
  if (!['darwin', 'win32'].includes(process.platform)) return
  const origin = new URL(startUrl).origin
  let account
  let disconnected = false
  let version = 0
  let retry
  let pairing
  let lastSync = 0
  // CMP-026: the robot starts at login while an account is signed in to the desktop app.
  const loginItem = companionLoginItem({ app })
  const atLogin = on => { try { on ? loginItem?.enable() : loginItem?.disable() } catch { /* best effort */ } }
  function spawnCompanion(output) {
    // The installed executable can also run the independent companion project.
    // Messages travel over private pipes, never the command line or environment.
    const args = app.isPackaged ? ['--scholarcal-companion'] : [path.join(__dirname, '../companion'), '--from-scholarcal']
    // No windowsHide: the companion is a GUI app with no console to hide, and on
    // Windows that flag makes its first message box invisible (DEV-023).
    const child = spawn(process.execPath, args, {
      detached: true, stdio: ['pipe', output ? 'pipe' : 'ignore', 'ignore'],
      env: { ...process.env, COMPANION_SERVER_URL: origin },
    })
    child.once('error', () => { /* Account changes retry from the next desktop launch. */ })
    child.stdin.on('error', () => {})
    child.unref()
    return child
  }
  function launch(payload) {
    if (payload.disconnect) {
      if (disconnected || !fs.existsSync(path.join(app.getPath('appData'), 'ScholarCal Companion'))) return
      disconnected = true
    } else disconnected = false
    spawnCompanion(false).stdin.end(JSON.stringify({ ...payload, issuedAt: Date.now() }) + '\n')
  }
  // DEV-023: once per signed-in account, hand the companion a single-use code
  // so it can add this computer to the owner's machines (any plan, Free
  // included). The companion asks the owner once; it ignores the code when
  // this computer is already on that account's list.
  const offered = new Set()
  async function offerMachine(id, epoch) {
    if (offered.has(id)) return
    const res = await win.webContents.session.fetch(origin + '/api/devices/enrollment-codes', {
      method: 'POST', credentials: 'include',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-ScholarCal-Companion': '1' },
      body: '{}',
    }).catch(() => null)
    if (!res?.ok || epoch !== version || win.isDestroyed()) return
    const payload = await res.json().catch(() => null)
    if (payload?.userId !== id || typeof payload.code !== 'string') return
    offered.add(id)
    launch({ enroll: payload.code, userId: id })
  }
  function firstLine(stream, timeoutMs) {
    return new Promise(resolve => {
      let text = ''
      const done = value => { clearTimeout(timer); stream.removeAllListeners('data'); resolve(value) }
      const timer = setTimeout(() => done(null), timeoutMs)
      stream.setEncoding('utf8')
      stream.on('data', chunk => {
        text += chunk
        // Electron on Windows writes a bare CRLF to stdout at startup; skip blank lines.
        let end
        while ((end = text.indexOf('\n')) >= 0) {
          const line = text.slice(0, end).trim()
          text = text.slice(end + 1)
          if (line) return done(line)
        }
        if (text.length > 512) done(null)
      })
      stream.once('end', () => done(null))
      stream.once('error', () => done(null))
    })
  }
  // PKCE handoff: the companion generates the verifier and sends only its
  // challenge back over the pipe; the server binds a 60-second single-use code
  // to it. This main process sends the Sec- header, which page scripts cannot.
  // A running companion first settles any recording (the user may take a while
  // to retry or discard), so the challenge, and therefore the code, comes after.
  async function sync(id, epoch) {
    disconnected = false
    lastSync = Date.now()
    const child = spawnCompanion(true)
    pairing = child
    try {
      child.stdin.write(JSON.stringify({ pair: true, userId: id, issuedAt: Date.now() }) + '\n')
      const line = await firstLine(child.stdout, 30 * 60_000)
      let answer
      try { answer = JSON.parse(line) } catch {}
      if (epoch !== version || win.isDestroyed()) return
      if (answer?.skip === true) { atLogin(true); return }
      const challenge = answer?.challenge
      if (typeof challenge !== 'string') throw new Error('Companion did not answer')
      if (epoch !== version || win.isDestroyed()) return
      const res = await win.webContents.session.fetch(origin + '/api/companion/session', {
        method: 'POST', credentials: 'include',
        headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-ScholarCal-Companion': '1' },
        body: JSON.stringify({ challenge }),
      })
      if (epoch !== version || win.isDestroyed()) return
      if (res.status === 403 || res.status === 401) {
        child.stdin.end()
        // CMP-027: signed in on Free (403) keeps a greyed robot in the menu bar,
        // also at login; no desktop session (401) removes the robot.
        const free = res.status === 403
        atLogin(free)
        launch(free ? { locked: true } : { disconnect: true })
        retry = setTimeout(() => connect(id, epoch), 5 * 60_000)
        return
      }
      if (!res.ok) throw new Error('Companion connection unavailable')
      const payload = await res.json()
      if (epoch !== version || payload.userId !== id || typeof payload.code !== 'string') return
      child.stdin.write(JSON.stringify({ code: payload.code }) + '\n')
      atLogin(true)
    } finally {
      if (pairing === child) pairing = undefined
      child.stdin.end()
      child.stdout?.destroy()
    }
  }
  function connect(id, epoch) {
    // DEV-023: after the robot is settled (paid, Free greyed, or already
    // connected), offer to add this computer. No desktop session: the code
    // request is refused and nothing is offered.
    sync(id, epoch).then(() => offerMachine(id, epoch)).catch(() => {
      if (epoch === version) retry = setTimeout(() => connect(id, epoch), 30_000)
    })
  }
  function change(event, id) {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        new URL(event.senderFrame.url).origin !== origin || (id !== null && typeof id !== 'string') || account === id) return
    clearTimeout(retry)
    // A superseded handoff must not mint a code for the previous account.
    pairing?.kill()
    const epoch = ++version
    // On a cold desktop start the companion can still be running independently.
    if (!id) { atLogin(false); launch({ disconnect: true }) }
    account = id
    if (id) connect(id, epoch)
  }
  ipcMain.on('companion:account', change)
  // CMP-012: a companion whose session expired forgets its account and shows
  // Reconnect; coming back to the desktop app re-runs the handoff (at most
  // every two minutes). A companion still signed in answers 'skip' at once.
  win.on('focus', () => {
    if (!account || pairing || Date.now() - lastSync < REPAIR_INTERVAL_MS) return
    clearTimeout(retry)
    connect(account, version)
  })
  win.once('closed', () => { ++version; clearTimeout(retry); pairing?.kill(); ipcMain.off('companion:account', change) })
  // CMP-007: the app menu opens the companion panel, for when its menu-bar
  // icon is hidden behind the notch or a crowded menu bar.
  return { open: () => { if (!win.isDestroyed() && account) launch({ open: true }) } }
}
module.exports = { registerCompanionLauncher }
