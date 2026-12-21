import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const minimatch = load('minimatch') as (file: string, pattern: string) => boolean

// The desktop app ships the companion as an extraResources copy filtered by
// electron/package.json; a page the companion loads but the filter drops is
// missing from every installed build (CMP-012 Reconnect, CMP-015 tray bubble).
const builder = JSON.parse(readFileSync(resolve(__dirname, '../electron/package.json'), 'utf8')).build
const companionResource = builder.extraResources.find((entry: { from: string }) => entry.from === '../companion')
const filters: string[] = companionResource.filter
const shipped = (file: string) => filters.some((pattern) => minimatch(file, pattern))

/** Every local file the companion's runtime code loads or requires. */
function localAssets(): string[] {
  const sources = readdirSync(__dirname).filter((file) => file.endsWith('.js') && !file.includes('.test.'))
  const assets = new Set<string>()
  for (const source of sources) {
    const text = readFileSync(join(__dirname, source), 'utf8')
    for (const match of text.matchAll(/path\.join\(__dirname,\s*(?:[^'")]*\?\s*)?'([^']+)'(?:\s*:\s*'([^']+)')?\)/g)) {
      assets.add(match[1])
      if (match[2]) assets.add(match[2])
    }
    for (const match of text.matchAll(/require\('\.\/([^']+)'\)/g)) {
      assets.add(/\.[a-z]+$/.test(match[1]) ? match[1] : match[1] + '.js')
    }
  }
  // Pages reference their stylesheets and scripts by relative path.
  for (const page of [...assets].filter((file) => file.endsWith('.html'))) {
    const html = readFileSync(join(__dirname, page), 'utf8')
    for (const match of html.matchAll(/(?:href|src)="(?!https?:|data:)([^"#?]+)"/g)) assets.add(match[1].replace(/^\.\//, ''))
  }
  return [...assets].sort()
}

describe('desktop packaging of the companion (CMP-012, CMP-015, DSK-004)', () => {
  it('TC-CMP-PKG-01: every page, stylesheet, script and image the companion loads is in the electron-builder filter', () => {
    const assets = localAssets()
    // The pages the review found missing are detected by the scan.
    expect(assets).toEqual(expect.arrayContaining(['reconnect.html', 'reconnect.css', 'tray-bubble.html', 'tray-bubble.css', 'robot.html', 'updates.js']))
    expect(assets.filter((file) => !shipped(file))).toEqual([])
    // Tests and sources outside the runtime stay out of the package.
    expect(shipped('overlay.test.ts')).toBe(false)
  })
})

describe('"Restart to update" in the tray menu (DSK-004)', () => {
  const updates = load('./updates.js')
  afterEach(() => updates.stop())

  it('TC-CMP-PKG-02: the robot\'s right-click menu offers the update the desktop app downloaded, above Quit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sc-updates-'))
    mkdirSync(join(dir, updates.STATE_DIR_NAME), { recursive: true })
    writeFileSync(join(dir, updates.STATE_DIR_NAME, 'state.json'), JSON.stringify({ ready: true, version: '2.9.1', pid: 0 }))
    updates.start({ app: { isPackaged: true, getPath: () => dir, getVersion: () => '2.9.0' }, argv: ['--scholarcal-companion'], intervalMs: 3_600_000 })

    const { attachCompanion } = load('./controller.js')
    const ipc = new EventEmitter()
    const contents: any = Object.assign(new EventEmitter(), { send: vi.fn(), isDevToolsOpened: () => false, mainFrame: { url: 'https://scholarcal.com/companion' } })
    const win: any = Object.assign(new EventEmitter(), {
      webContents: contents, isDestroyed: () => false, isVisible: () => false, isFocused: () => false,
      show: vi.fn(), hide: vi.fn(), focus: vi.fn(), close: vi.fn(), getSize: () => [340, 400], setPosition: vi.fn(), setClosable: vi.fn(), setContentSize: vi.fn(),
    })
    let template: any[] = []
    const trays: any[] = []
    const display = { bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }
    attachCompanion(win, 'https://scholarcal.com', {
      app: Object.assign(new EventEmitter(), { getPath: () => dir, quit: vi.fn(), focus: vi.fn() }),
      BrowserWindow: class extends EventEmitter {
        webContents = Object.assign(new EventEmitter(), { send: vi.fn() })
        constructor(public options: any) { super() }
        setContentProtection() {} setIgnoreMouseEvents() {} setVisibleOnAllWorkspaces() {} setAlwaysOnTop() {}
        loadFile() {} showInactive() {} hide() {} destroy() {} isDestroyed() { return false }
        getPosition() { return [0, 0] } setPosition() {}
      },
      dialog: { showMessageBox: vi.fn(), showMessageBoxSync: vi.fn() },
      globalShortcut: { register: vi.fn(() => true), unregister: vi.fn() },
      ipcMain: { on: (name: string, fn: any) => ipc.on(name, fn), off: (name: string, fn: any) => ipc.off(name, fn) },
      Menu: { buildFromTemplate: (items: any[]) => { template = items; return { popup() {}, items } } },
      nativeImage: { createFromPath: () => ({ setTemplateImage() {} }) },
      screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display], getDisplayMatching: () => display, getDisplayNearestPoint: () => display, getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
      Tray: class extends EventEmitter {
        popUpContextMenu = vi.fn()
        constructor() { super(); trays.push(this) }
        setToolTip() {} setTitle() {} destroy() {}
        getBounds() { return { x: 1200, y: 0, width: 24, height: 24 } }
      },
    })
    ipc.emit('companion:state', { sender: contents, senderFrame: contents.mainFrame }, { enabled: true, recording: false, busy: false })
    trays[0].emit('right-click')
    const labels = template.map((item) => item.label ?? item.type)
    expect(labels).toContain('Restart to update (2.9.1)')
    expect(labels.indexOf('Restart to update (2.9.1)')).toBe(labels.indexOf('Quit companion') - 1)
  })
})
