/**
 * DSK-012: one ScholarCal window process per user. The menu-bar companion is
 * the same Mac app bundle, so opening ScholarCal from Spotlight, Finder or the
 * Dock while only the companion runs starts the main app from the companion
 * (companion/reopen.js). A second main process hands over to the first one,
 * which brings its window forward (or opens one if it was closed).
 */
function claimSingleInstance({ app, showWindow }) {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return false
  }
  app.on('second-instance', () => {
    app.whenReady().then(showWindow).catch(() => { /* best effort */ })
  })
  return true
}

module.exports = { claimSingleInstance }
