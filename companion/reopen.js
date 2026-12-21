/**
 * DSK-012: the companion is the same Mac app bundle as ScholarCal (started with
 * `--scholarcal-companion`). When only the companion runs, macOS treats opening
 * ScholarCal from Spotlight, Finder or the Dock as reopening the companion.
 * That must open the main ScholarCal window, not the robot's dropdown.
 */
function reopenAction({ packaged, platform, argv }) {
  // Only the copy bundled inside ScholarCal.app (started with
  // --scholarcal-companion) shares the app; the standalone robot does not.
  const bundled = argv.includes('--scholarcal-companion')
  return packaged && bundled && platform === 'darwin' ? 'desktop-window' : 'companion-panel'
}

/** The .app bundle that contains this executable (Contents/MacOS/<name>). */
function appBundlePath(execPath) {
  const path = require('node:path')
  return path.dirname(path.dirname(path.dirname(execPath)))
}

/**
 * Starts the installed ScholarCal app in its main (window) mode. It goes
 * through macOS (`open -n`) so the Dock shows it as the ScholarCal icon the
 * person pinned, not as a second, unpinned icon.
 */
function launchDesktopWindow({ spawn, execPath }) {
  const child = spawn('/usr/bin/open', ['-n', appBundlePath(execPath)], { detached: true, stdio: 'ignore' })
  child.once('error', () => { /* best effort */ })
  child.unref()
  return child
}

/**
 * DSK-013: the companion lives in the menu bar and never shows a Dock icon,
 * however it was started (desktop app, login, installer or a reopen).
 */
function hideFromDock(app) {
  try { app.dock?.hide() } catch { /* not macOS, or too early: retried when ready */ }
}

module.exports = { appBundlePath, hideFromDock, reopenAction, launchDesktopWindow }
