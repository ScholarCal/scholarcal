'use strict'

/**
 * DSK-015: the desktop window follows the app's own Light/Dark setting.
 *
 * The page reports its theme (see preload.js). The window background and the
 * title bar then match it:
 * - Windows: the system draws the title bar and follows nativeTheme.
 * - Linux: the window manager's title bar can't be recoloured, so ScholarCal
 *   draws its own buttons (linuxWindowChrome.js) and recolours them here.
 * - macOS: no title bar strip (DSK-010); only the background changes, and
 *   nativeTheme is left alone so macOS menus are untouched.
 * The setting is the desktop app's own; it is not shared with the website.
 */

const THEME_CHANNEL = 'window:theme'

// ScholarCal's page background (--background in app/globals.css).
const BACKGROUNDS = { light: '#f8fafc', dark: '#0a0a0a' }
const { OVERLAY_COLORS } = require('./linuxWindowChrome')

function isTheme(value) {
  return value === 'light' || value === 'dark' || value === 'system'
}

class WindowTheme {
  /**
   * @param {{ platform: string, nativeTheme: { themeSource: string }, ipcMain: { on: Function, removeListener: Function }, appOrigin: string }} deps
   */
  constructor({ platform, nativeTheme, ipcMain, appOrigin }) {
    this.platform = platform
    this.nativeTheme = nativeTheme
    this.ipcMain = ipcMain
    this.appOrigin = appOrigin
  }

  /** Only ScholarCal's own pages set the theme, not sign-in pages on other sites. */
  fromApp(url) {
    try { return new URL(url).origin === this.appOrigin } catch { return false }
  }

  apply(win, theme) {
    if (!isTheme(theme)) return
    // On Windows this colours the title bar the system draws.
    // "system" gives the choice back to the computer's own setting.
    if (this.platform === 'win32') this.nativeTheme.themeSource = theme
    const shown = theme === 'system' ? (this.nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : theme
    try { win.setBackgroundColor(BACKGROUNDS[shown]) } catch {}
    if (this.platform === 'linux') { try { win.setTitleBarOverlay(OVERLAY_COLORS[shown]) } catch {} }
  }

  attach(win) {
    const listener = (event, theme) => {
      if (event.sender !== win.webContents) return
      if (!this.fromApp(event.senderFrame ? event.senderFrame.url : win.webContents.getURL())) return
      this.apply(win, theme)
    }
    this.ipcMain.on(THEME_CHANNEL, listener)
    win.on('closed', () => this.ipcMain.removeListener(THEME_CHANNEL, listener))
  }
}

module.exports = { BACKGROUNDS, THEME_CHANNEL, WindowTheme, isTheme }
