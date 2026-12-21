import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const load = createRequire(import.meta.url)
const { BUTTONS_INSET_PX, attachMacWindowChrome, dragCss, insetCss, windowOptions } = load('./macWindowChrome.js')

function fakeWindow(fullScreen = false) {
  const win = new EventEmitter() as EventEmitter & { webContents: EventEmitter & Record<string, unknown>; isFullScreen: () => boolean }
  const contents = new EventEmitter() as EventEmitter & Record<string, unknown>
  const inserted: string[] = []
  const removed: string[] = []
  let n = 0
  contents.insertCSS = async (css: string) => { inserted.push(css); return `key${++n}` }
  contents.removeInsertedCSS = async (key: string) => { removed.push(key) }
  Object.assign(contents, { inserted, removed })
  win.webContents = contents
  win.isFullScreen = () => fullScreen
  return win
}
const tick = () => new Promise(r => setTimeout(r, 0))

describe('macOS window has no separate title bar strip (DSK-010)', () => {
  it('TC-DSK-CHROME-01: hides the title bar and keeps the window buttons', () => {
    expect(windowOptions()).toEqual({ titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 26 } })
  })

  it('TC-DSK-CHROME-02: the top bars drag the window, their controls stay clickable, and every page has a drag strip', () => {
    const css = dragCss()
    expect(css).toContain('.scholarcal-shell > nav, .marketing-header { -webkit-app-region: drag; }')
    expect(css).toContain('.scholarcal-shell > nav button')
    expect(css).toContain('.marketing-header a')
    expect(css).toMatch(/\{ -webkit-app-region: no-drag; \}/)
    expect(css).toMatch(/html::before \{[^}]*position: fixed; top: 0;[^}]*-webkit-app-region: drag;/)
    expect(insetCss()).toContain(`.scholarcal-shell > nav > div:first-child { padding-left: ${BUTTONS_INSET_PX}px !important; }`)
  })

  it('TC-DSK-CHROME-06: things floating over the top bar (assistant, dialogs, menus) still take clicks', () => {
    const css = dragCss()
    const rule = css.split('\n').find(line => line.includes('[data-window-no-drag]'))
    expect(rule).toBeDefined()
    for (const sel of ['[data-window-no-drag]', '[role="dialog"]', '[role="menu"]', '[data-radix-popper-content-wrapper]']) expect(rule).toContain(sel)
    expect(rule).toMatch(/\{ -webkit-app-region: no-drag; \}$/)
    // The drag rules come first, so these no-drag areas are cut out of them.
    expect(css.indexOf(rule!)).toBeGreaterThan(css.indexOf('-webkit-app-region: drag; }'))
    const widget = readFileSync(join(__dirname, '../src/components/chat/FloatingChatWidget.tsx'), 'utf8')
    expect(widget.match(/data-window-no-drag/g)?.length).toBe(2)
  })

  it('TC-DSK-CHROME-03: applies the CSS on each page and drops the button inset in full screen', async () => {
    const win = fakeWindow()
    attachMacWindowChrome(win)
    win.webContents.emit('dom-ready'); await tick()
    expect(win.webContents.inserted).toEqual([dragCss(), insetCss()])
    win.emit('enter-full-screen'); await tick()
    expect(win.webContents.removed).toEqual(['key2'])
    win.emit('leave-full-screen'); await tick()
    expect(win.webContents.inserted).toEqual([dragCss(), insetCss(), insetCss()])
    // A new page gets both again.
    win.webContents.emit('did-navigate'); win.webContents.emit('dom-ready'); await tick()
    expect(win.webContents.inserted.slice(-2)).toEqual([dragCss(), insetCss()])
  })

  it('TC-DSK-CHROME-04: opening in full screen adds no inset', async () => {
    const win = fakeWindow(true)
    attachMacWindowChrome(win)
    win.webContents.emit('dom-ready'); await tick()
    expect(win.webContents.inserted).toEqual([dragCss()])
  })

  it('TC-DSK-CHROME-05: main.js uses it only on macOS and keeps the desktop top bar on screen', () => {
    const main = readFileSync(join(__dirname, 'main.js'), 'utf8')
    expect(main).toMatch(/process\.platform === 'darwin' \? macWindowChrome\.windowOptions\(\)/)
    expect(main).toMatch(/: \{ titleBarStyle: 'default' \}\),/)
    expect(main).toMatch(/if \(process\.platform === 'darwin'\) macWindowChrome\.attachMacWindowChrome\(win\)/)
    expect(main).toMatch(/minWidth: 1024,/)
  })
})
