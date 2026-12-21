// "Restart to update" for the tray companion (DSK-004).
//
// The bundled companion runs from the desktop app's executable, so it updates
// with the desktop shell. The desktop's updater (electron/updater.js) writes
// <appData>/ScholarCal Updates/state.json once an update is downloaded; this
// module turns that into a tray menu item. Choosing it either asks the running
// desktop app to install (request.json, picked up within 15 s) or, when the
// desktop app is closed, starts it with --scholarcal-update, which installs as
// soon as the download is verified. Either way the desktop first asks this
// companion to settle any recording and quit ({ quitForUpdate }).
//
// Wiring (one line each, left to the tray owner in controller.js):
//   template: ...require('./updates').menuItems(),
//   rebuild:  require('./updates').onChange(rebuildMenu)
const path = require('node:path')
const fs = require('node:fs')

const STATE_DIR_NAME = 'ScholarCal Updates'
const listeners = new Set()
let ctx = null
let last = null
let timer = null

function readState(dir, readFile = fs.readFileSync) {
  try {
    const state = JSON.parse(readFile(path.join(dir, 'state.json'), 'utf8'))
    return state && typeof state === 'object' ? state : null
  } catch { return null }
}

function pidAlive(pid, kill = process.kill) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { kill(pid, 0); return true } catch (error) { return error?.code === 'EPERM' }
}

/** Pure: the menu items to show for a given update state. */
function itemsFor(state, { bundled, current, onRestart }) {
  if (!bundled || !state?.ready || !state.version || state.version === current) return []
  return [{ label: `Restart to update (${state.version})`, click: onRestart }]
}

function restart() {
  if (!ctx) return
  const { spawn, dir, now, kill } = ctx
  const state = readState(dir)
  if (state && pidAlive(state.pid, kill)) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'request.json'), JSON.stringify({ action: 'restart', at: now() }))
    return
  }
  // The desktop app is closed: start it in install mode. It quits this companion first.
  const child = spawn(process.execPath, ['--scholarcal-update'], { detached: true, stdio: 'ignore' })
  child.once?.('error', () => {})
  child.unref?.()
}

function menuItems() {
  return itemsFor(last, { bundled: Boolean(ctx?.bundled), current: ctx?.app.getVersion(), onRestart: restart })
}

function onChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function refresh() {
  if (!ctx) return
  const next = readState(ctx.dir)
  const key = s => (s?.ready ? String(s.version) : '')
  if (key(next) !== key(last)) {
    last = next
    for (const listener of listeners) { try { listener() } catch {} }
  } else last = next
}

/** Called once from companion/main.js. */
function start({ app, spawn = require('node:child_process').spawn, argv = process.argv, now = () => Date.now(), kill = process.kill, intervalMs = 60_000 }) {
  if (process.windowsStore) return
  ctx = {
    app, spawn, now, kill,
    // Only the copy bundled inside ScholarCal.app / ScholarCal.exe updates with the desktop shell.
    bundled: app.isPackaged && argv.includes('--scholarcal-companion'),
    dir: path.join(app.getPath('appData'), STATE_DIR_NAME),
  }
  refresh()
  clearInterval(timer)
  timer = setInterval(refresh, intervalMs)
  timer.unref?.()
}

function stop() {
  clearInterval(timer)
  timer = null
  ctx = null
  last = null
  listeners.clear()
}

module.exports = { start, stop, menuItems, onChange, refresh, restart, itemsFor, readState, pidAlive, STATE_DIR_NAME }
