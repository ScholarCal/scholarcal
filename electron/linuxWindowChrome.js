'use strict'

/**
 * DSK-015 on Linux: the title bar is drawn by ScholarCal, not the desktop.
 *
 * On Linux the window manager usually draws the title bar, and an app cannot
 * recolour it. So the system title bar is hidden and Electron draws the
 * minimise / maximise / close buttons over the right end of ScholarCal's own
 * top bar, in the app's Light or Dark colours. The top bar drags the window,
 * the same way as on macOS (DSK-010).
 */

const { TOP_BARS, attachMacWindowChrome } = require('./macWindowChrome')

// Same height as ScholarCal's top bar, so the buttons sit in it.
const OVERLAY_HEIGHT = 64
// Room kept free on the right of the top bar for the three buttons.
const BUTTONS_INSET_PX = 144

// ScholarCal's background and text colours (app/globals.css).
const OVERLAY_COLORS = {
  light: { color: '#f8fafc', symbolColor: '#0a0a0a' },
  dark: { color: '#0a0a0a', symbolColor: '#fafafa' },
}

function windowOptions(theme = 'dark') {
  return { titleBarStyle: 'hidden', titleBarOverlay: { ...OVERLAY_COLORS[theme], height: OVERLAY_HEIGHT } }
}

function insetCss() {
  return TOP_BARS.map(bar => `${bar} > div:first-child { padding-right: ${BUTTONS_INSET_PX}px !important; }`).join('\n')
}

function attachLinuxWindowChrome(win) {
  attachMacWindowChrome(win, insetCss())
}

module.exports = { BUTTONS_INSET_PX, OVERLAY_COLORS, OVERLAY_HEIGHT, attachLinuxWindowChrome, insetCss, windowOptions }
