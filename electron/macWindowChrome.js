'use strict'

/**
 * DSK-010: no separate title bar strip on macOS.
 *
 * The window used the default macOS title bar: a grey strip above the page
 * that clashes with ScholarCal (dark grey above a white page in light mode).
 * The window now hides it (`hiddenInset`) and keeps the red/yellow/green
 * window buttons floating over the page's own top bar, which is made
 * draggable so the window can still be moved.
 */

// Centres the 12 px window buttons in ScholarCal's 64 px top bar.
const TRAFFIC_LIGHTS = { x: 20, y: 26 }
// Room kept free on the left of the top bar for the window buttons.
const BUTTONS_INSET_PX = 84
// Thin strip at the very top of every page (including sign-in pages on other
// sites) so the window can always be dragged, even where no top bar exists.
const DRAG_STRIP_PX = 12

const TOP_BARS = ['.scholarcal-shell > nav', '.marketing-header']
const CONTROLS = 'a, button, input, select, textarea, summary, [role="button"], [role="tab"], [role="menuitem"]'
// Things that float over the top bar (the assistant button and panel,
// dialogs, menus, pop-ups). Electron decides window dragging by screen area,
// not by what is on top, so these must opt out or they stop taking clicks.
const FLOATING = '[data-window-no-drag], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]'

function windowOptions() {
  return { titleBarStyle: 'hiddenInset', trafficLightPosition: { ...TRAFFIC_LIGHTS } }
}

/** CSS that makes the page's top bar the window's drag handle. */
function dragCss() {
  const bars = TOP_BARS.join(', ')
  const controls = TOP_BARS.map(bar => CONTROLS.split(', ').map(c => `${bar} ${c}`).join(', ')).join(', ')
  return [
    `html::before { content: ""; position: fixed; top: 0; left: 0; right: 0; height: ${DRAG_STRIP_PX}px; -webkit-app-region: drag; z-index: 2147483647; }`,
    `${bars} { -webkit-app-region: drag; }`,
    `${controls} { -webkit-app-region: no-drag; }`,
    `${FLOATING} { -webkit-app-region: no-drag; }`,
  ].join('\n')
}

/** CSS that keeps the top bar's first items clear of the window buttons. */
function insetCss() {
  return TOP_BARS.map(bar => `${bar} > div:first-child { padding-left: ${BUTTONS_INSET_PX}px !important; }`).join('\n')
}

/**
 * Apply the CSS to every page the window loads. The inset is dropped in full
 * screen, where macOS hides the window buttons.
 */
function attachMacWindowChrome(win, inset = insetCss()) {
  const contents = win.webContents
  let insetKey = null
  async function applyInset() {
    if (insetKey || win.isFullScreen()) return
    try { insetKey = await contents.insertCSS(inset) } catch { insetKey = null }
  }
  async function removeInset() {
    const key = insetKey
    insetKey = null
    if (key) { try { await contents.removeInsertedCSS(key) } catch {} }
  }
  contents.on('did-navigate', () => { insetKey = null })
  contents.on('dom-ready', () => {
    contents.insertCSS(dragCss()).catch(() => {})
    void applyInset()
  })
  win.on('enter-full-screen', () => { void removeInset() })
  win.on('leave-full-screen', () => { void applyInset() })
}

module.exports = { TOP_BARS, BUTTONS_INSET_PX, DRAG_STRIP_PX, TRAFFIC_LIGHTS, attachMacWindowChrome, dragCss, insetCss, windowOptions }
