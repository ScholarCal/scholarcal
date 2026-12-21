import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const load = createRequire(import.meta.url)
const { BACKGROUNDS, THEME_CHANNEL, WindowTheme } = load('./windowTheme.js')
const linux = load('./linuxWindowChrome.js')

function setup(platform: string, systemDark = false) {
  const ipcMain = new EventEmitter()
  const nativeTheme = { themeSource: 'system', get shouldUseDarkColors() { return this.themeSource === 'dark' || (this.themeSource === 'system' && systemDark) } }
  const colors: string[] = []
  const overlays: unknown[] = []
  const win = new EventEmitter() as EventEmitter & Record<string, any>
  win.webContents = { getURL: () => 'https://scholarcal.com/dashboard' }
  win.setBackgroundColor = (c: string) => colors.push(c)
  win.setTitleBarOverlay = (o: unknown) => overlays.push(o)
  new WindowTheme({ platform, nativeTheme, ipcMain, appOrigin: 'https://scholarcal.com' }).attach(win)
  const send = (theme: unknown, url = 'https://scholarcal.com/settings', sender = win.webContents) =>
    ipcMain.emit(THEME_CHANNEL, { sender, senderFrame: { url } }, theme)
  return { ipcMain, nativeTheme, colors, overlays, win, send }
}

describe('desktop window follows the app Light/Dark setting (DSK-015)', () => {
  it('TC-DSK-THEME-01: on Windows the system title bar and the background follow the setting', () => {
    const t = setup('win32')
    t.send('dark')
    expect(t.nativeTheme.themeSource).toBe('dark')
    expect(t.colors.at(-1)).toBe(BACKGROUNDS.dark)
    t.send('light')
    expect(t.nativeTheme.themeSource).toBe('light')
    expect(t.colors.at(-1)).toBe(BACKGROUNDS.light)
    expect(t.overlays).toEqual([])
  })

  it('TC-DSK-THEME-06: on Linux ScholarCal draws its own title bar buttons and recolours them', () => {
    expect(linux.windowOptions()).toEqual({ titleBarStyle: 'hidden', titleBarOverlay: { ...linux.OVERLAY_COLORS.dark, height: 64 } })
    expect(linux.insetCss()).toContain(`.scholarcal-shell > nav > div:first-child { padding-right: ${linux.BUTTONS_INSET_PX}px !important; }`)
    const t = setup('linux')
    t.send('light')
    expect(t.overlays.at(-1)).toEqual(linux.OVERLAY_COLORS.light)
    expect(t.colors.at(-1)).toBe(BACKGROUNDS.light)
    t.send('dark')
    expect(t.overlays.at(-1)).toEqual(linux.OVERLAY_COLORS.dark)
    // The window manager's title bar can't be recoloured, so nativeTheme isn't used.
    expect(t.nativeTheme.themeSource).toBe('system')
    const main = readFileSync(join(__dirname, 'main.js'), 'utf8')
    expect(main).toMatch(/process\.platform === 'linux' \? linuxWindowChrome\.windowOptions\(\)/)
    expect(main).toMatch(/if \(process\.platform === 'linux'\) linuxWindowChrome\.attachLinuxWindowChrome\(win\)/)
  })

  it('TC-DSK-THEME-02: "System" hands the strip back to the computer setting', () => {
    const t = setup('win32', true)
    t.send('light')
    t.send('system')
    expect(t.nativeTheme.themeSource).toBe('system')
    expect(t.colors.at(-1)).toBe(BACKGROUNDS.dark)
  })

  it('TC-DSK-THEME-03: on macOS only the background changes; macOS menus are left alone', () => {
    const t = setup('darwin')
    t.send('light')
    expect(t.nativeTheme.themeSource).toBe('system')
    expect(t.colors).toEqual([BACKGROUNDS.light])
  })

  it('TC-DSK-THEME-04: other sites, other windows and bad values change nothing', () => {
    const t = setup('win32')
    t.send('dark', 'https://accounts.google.com/signin')
    t.send('dark', 'https://scholarcal.com/x', { other: true } as any)
    t.send('purple')
    expect(t.nativeTheme.themeSource).toBe('system')
    expect(t.colors).toEqual([])
    t.win.emit('closed')
    expect(t.ipcMain.listenerCount(THEME_CHANNEL)).toBe(0)
  })

  it('TC-DSK-THEME-05: the page reports its theme and main.js wires it for every platform', () => {
    const preload = readFileSync(join(__dirname, 'preload.js'), 'utf8')
    expect(preload).toContain("ipcRenderer.send('window:theme', theme)")
    expect(preload).toContain("attributeFilter: ['class']")
    expect(preload).toMatch(/setting === 'system' \? 'system'/)
    const main = readFileSync(join(__dirname, 'main.js'), 'utf8')
    expect(main).toMatch(/new WindowTheme\(\{ platform: process\.platform, nativeTheme, ipcMain, appOrigin: new URL\(startUrl\)\.origin \}\)\.attach\(win\)/)
  })
})
