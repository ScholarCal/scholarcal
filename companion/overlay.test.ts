import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { attachCompanion } = load('./controller.js')
const { dragOverlayPosition, panelBesideRobot, panelPosition, restoreOverlayPosition } = load('./placement.js')

const origin = 'https://scholarcal.com'
const primary = { bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } }
const second = { bounds: { x: 1440, y: 0, width: 1920, height: 1080 }, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } }

function harness({ saved, shortcutTaken = [] as string[] }: { saved?: object; shortcutTaken?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sc-companion-'))
  if (saved) writeFileSync(join(dir, 'companion.json'), JSON.stringify(saved))
  const ipc = new EventEmitter()
  const sent: unknown[][] = []
  const contents: any = Object.assign(new EventEmitter(), { send: (...args: unknown[]) => sent.push(args), isDevToolsOpened: () => false })
  contents.mainFrame = { url: origin + '/companion' }
  let visible = false
  const win: any = Object.assign(new EventEmitter(), {
    webContents: contents, isDestroyed: () => false, isVisible: () => visible, isFocused: () => visible,
    show: vi.fn(() => { visible = true; win.emit('show') }), hide: vi.fn(() => { visible = false; win.emit('hide') }), focus: vi.fn(), close: vi.fn(),
    getSize: () => [340, 400], setPosition: vi.fn(), setClosable: vi.fn(), setContentSize: vi.fn(),
  })
  const overlays: any[] = []
  const trays: any[] = []
  let template: any[] = []
  const registered = new Map<string, () => void>()
  const electron = {
    app: Object.assign(new EventEmitter(), { getPath: () => dir, quit: vi.fn(), focus: vi.fn() }),
    BrowserWindow: class extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), { send: vi.fn() })
      position: [number, number]
      constructor(public options: any) { super(); this.position = [options.x, options.y]; overlays.push(this) }
      setContentProtection() {} setIgnoreMouseEvents = vi.fn(); setVisibleOnAllWorkspaces = vi.fn(); setAlwaysOnTop = vi.fn()
      loadFile() {} showInactive = vi.fn(() => this.emit('show')); hide() {} destroy() {} isDestroyed() { return false }
      getPosition() { return this.position }
      setPosition = vi.fn((x: number, y: number) => { this.position = [x, y] })
    },
    dialog: { showMessageBox: vi.fn(async () => ({ response: 1 })), showMessageBoxSync: vi.fn(() => 0) },
    globalShortcut: {
      register: vi.fn((accelerator: string, fn: () => void) => {
        if (shortcutTaken.includes(accelerator)) return false
        registered.set(accelerator, fn)
        return true
      }),
      unregister: vi.fn((accelerator: string) => registered.delete(accelerator)),
    },
    ipcMain: { on: (name: string, fn: any) => ipc.on(name, fn), off: (name: string, fn: any) => ipc.off(name, fn) },
    Menu: { buildFromTemplate: (items: any[]) => { template = items; return { popup() {}, items } } },
    nativeImage: { createFromPath: (file: string) => ({ file, setTemplateImage() {} }) },
    screen: {
      getPrimaryDisplay: () => primary,
      getAllDisplays: () => [primary, second],
      getDisplayMatching: (area: { x: number }) => (area.x >= 1440 ? second : primary),
      getDisplayNearestPoint: (point: { x: number }) => (point.x >= 1440 ? second : primary),
      getCursorScreenPoint: () => ({ x: 100, y: 100 }),
    },
    Tray: class extends EventEmitter {
      popUpContextMenu = vi.fn()
      constructor() { super(); trays.push(this) }
      setToolTip() {} setTitle() {} destroy() {}
      getBounds() { return { x: 1200, y: 0, width: 24, height: 24 } }
    },
  }
  const companion = attachCompanion(win, origin, electron)
  trays.shift() // CMP-025: the standby icon from launch; trays[] holds the real robot trays.
  const page = { sender: contents, senderFrame: contents.mainFrame }
  const state = (value: unknown) => ipc.emit('companion:state', page, value)
  const enable = () => {
    state({ enabled: true, recording: false, busy: false })
    const overlay = overlays[0]
    overlay.webContents.emit('did-finish-load')
    return overlay
  }
  const fromOverlay = (overlay: any, channel: string, ...args: unknown[]) => ipc.emit(channel, { sender: overlay.webContents }, ...args)
  const prefs = () => JSON.parse(readFileSync(join(dir, 'companion.json'), 'utf8'))
  const actions = () => sent.filter(([channel]) => channel === 'companion:action').map(([, ...rest]) => rest)
  const menuItem = (label: string) => { trays[0].emit('right-click'); return template.find(item => item.label === label) }
  return { sent, companion, win, ipc, page, state, enable, fromOverlay, prefs, actions, menuItem, registered, electron, trays, overlays }
}

describe('robot overlay placement (CMP-005)', () => {
  it('TC-CMP-CTL-06: dragging moves the robot with screen deltas, clamps it to the work area and saves the spot', () => {
    const h = harness()
    const overlay = h.enable()
    expect(overlay.options).toMatchObject({ x: 1440 - 274 - 16, y: 25 + 875 - 270 - 16 })
    h.fromOverlay(overlay, 'companion:drag', 'start')
    h.fromOverlay(overlay, 'companion:drag', 'move', -300, -200)
    expect(overlay.setPosition).toHaveBeenLastCalledWith(1150 - 300, 614 - 200)
    // Past the top-left corner of the screen it stops at the work area (below the menu bar).
    h.fromOverlay(overlay, 'companion:drag', 'move', -5000, -5000)
    expect(overlay.setPosition).toHaveBeenLastCalledWith(0, 25)
    h.fromOverlay(overlay, 'companion:drag', 'move', 'x', 1)
    expect(overlay.setPosition).toHaveBeenCalledTimes(2)
    h.fromOverlay(overlay, 'companion:drag', 'end')
    expect(h.prefs().position).toEqual({ x: 0, y: 25 })
    // Only the overlay page can move the overlay.
    h.ipc.emit('companion:drag', h.page, 'start')
    h.ipc.emit('companion:drag', h.page, 'move', 100, 100)
    expect(overlay.setPosition).toHaveBeenCalledTimes(2)
  })

  it('TC-CMP-CTL-07: a press without movement opens the companion; the saved spot is restored unless it is off-screen', () => {
    const h = harness({ saved: { position: { x: 1600, y: 300 } } })
    const overlay = h.enable()
    expect(overlay.options).toMatchObject({ x: 1600, y: 300 })
    h.win.show.mockClear()
    h.fromOverlay(overlay, 'companion:drag', 'start')
    h.fromOverlay(overlay, 'companion:drag', 'click')
    expect(h.win.show).toHaveBeenCalledOnce()
    const gone = harness({ saved: { position: { x: 5000, y: 300 } } }).enable()
    expect(gone.options).toMatchObject({ x: 1150, y: 614 })
  })

  it('places, restores and clamps with pure geometry helpers', () => {
    const size = { width: 274, height: 270 }
    expect(restoreOverlayPosition({ x: 'a' }, size, [primary], primary.workArea)).toEqual({ x: 1150, y: 614 })
    expect(restoreOverlayPosition({ x: 1300, y: 10 }, size, [primary], primary.workArea)).toEqual({ x: 1150, y: 614 })
    // Dragging onto a second display clamps to that display.
    expect(dragOverlayPosition({ x: 1150, y: 600 }, { dx: 3000, dy: 0 }, size, (area: { x: number }) => (area.x >= 1440 ? second : primary)))
      .toEqual({ x: 1440 + 1920 - 274, y: 600 })
    expect(dragOverlayPosition({ x: 0, y: 0 }, { dx: NaN, dy: 0 }, size, () => primary)).toBeNull()
  })
})

describe('robot overlay on every Space (CMP-006)', () => {
  it('TC-CMP-CTL-08: pins the robot to all Spaces after it is shown, without changing the app into a Dock app', () => {
    const h = harness()
    const overlay = h.enable()
    expect(overlay.options).toMatchObject({ closable: false, minimizable: false, maximizable: false, acceptFirstMouse: true, alwaysOnTop: true })
    expect(overlay.showInactive).toHaveBeenCalled()
    const calls = overlay.setVisibleOnAllWorkspaces.mock.calls
    expect(calls.length).toBeGreaterThan(0)
    // Every call skips TransformProcessType, which would otherwise make the
    // companion a regular foreground app (Dock icon; tiled by AeroSpace).
    for (const call of calls) expect(call).toEqual([true, { visibleOnFullScreen: true, skipTransformProcessType: true }])
    expect(overlay.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    const before = calls.length
    overlay.emit('show')
    expect(overlay.setVisibleOnAllWorkspaces.mock.calls.length).toBe(before + 1)
  })

  it('TC-CMP-CTL-16: quitting releases the button-less windows so app.quit() can close them', () => {
    const h = harness()
    const overlay = h.enable()
    overlay.destroy = vi.fn()
    h.electron.app.emit('before-quit')
    expect(h.win.setClosable).toHaveBeenLastCalledWith(true)
    expect(overlay.destroy).toHaveBeenCalledOnce()
  })

  it('TC-CMP-CTL-09: the companion stays an LSUIElement app (no Dock icon)', () => {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'))
    expect(pkg.build.mac.extendInfo.LSUIElement).toBe(true)
    expect(readFileSync(resolve(__dirname, 'main.js'), 'utf8')).toContain('app.dock?.hide()')
  })
})

describe('opening the companion without the menu-bar icon (CMP-007)', () => {
  it('TC-CMP-CTL-10: registers a configurable global shortcut that toggles the panel', () => {
    const h = harness()
    h.enable()
    const [accelerator, open] = [...h.registered.entries()][0]
    expect(accelerator).toBe('CommandOrControl+Shift+Space')
    open()
    expect(h.win.show).toHaveBeenCalled()
    open()
    // enable() hid the window once; the second press hides the open panel.
    expect(h.win.hide).toHaveBeenCalledTimes(2)
    const submenu = h.menuItem('Agenda and chat shortcut').submenu
    expect(submenu.map((item: any) => item.label)).toContain('Off')
    submenu.find((item: any) => item.label === 'Off').click()
    expect(h.registered.size).toBe(0)
    expect(h.prefs().shortcut).toBe('off')
    const other = h.menuItem('Agenda and chat shortcut').submenu.find((item: any) => item.label !== 'Off' && !item.checked)
    other.click()
    expect([...h.registered.keys()]).toHaveLength(1)
    h.state({ enabled: false })
    expect(h.registered.size).toBe(0)
  })

  it('TC-CMP-CTL-11: a shortcut taken by another app is flagged and an invalid saved one falls back to the default', () => {
    const h = harness({ saved: { shortcut: 'Command+Q' }, shortcutTaken: ['CommandOrControl+Shift+Space'] })
    h.enable()
    expect(h.registered.size).toBe(0)
    const labels = h.menuItem('Agenda and chat shortcut').submenu.map((item: any) => item.label)
    expect(labels.some((label: string) => label.endsWith('(unavailable)'))).toBe(true)
  })

  it('TC-CMP-CTL-12: the desktop app menu and a running companion can open the panel', () => {
    const h = harness()
    h.companion.open()
    expect(h.win.show).not.toHaveBeenCalled()
    h.enable()
    expect(h.win.show).toHaveBeenCalledOnce()
    expect(h.win.hide).not.toHaveBeenCalled()
    const desktop = readFileSync(resolve(__dirname, '../electron/main.js'), 'utf8')
    expect(desktop).toContain("label: 'Open ScholarCal companion', click: () => companion.open()")
    const launcher = readFileSync(resolve(__dirname, '../electron/launchCompanion.js'), 'utf8')
    expect(launcher).toContain("launch({ open: true })")
    expect(readFileSync(resolve(__dirname, 'main.js'), 'utf8')).toContain('if (payload?.open) companion?.open()')
  })

  it('TC-CMP-CTL-13: the menu-bar robot is a black-and-alpha template image at 18 and 36 px', () => {
    for (const [file, size] of [['robotTemplate.png', 18], ['robotTemplate@2x.png', 36]] as const) {
      const png = readFileSync(resolve(__dirname, file))
      expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]]).toEqual([size, size, 8, 6])
      const chunks: Buffer[] = []
      for (let at = 8; at < png.length;) {
        const length = png.readUInt32BE(at)
        if (png.toString('ascii', at + 4, at + 8) === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + length))
        at += 12 + length
      }
      const raw = inflateSync(Buffer.concat(chunks))
      const stride = size * 4
      let previous = Buffer.alloc(stride)
      let opaque = 0
      for (let y = 0; y < size; y++) {
        const filter = raw[y * (stride + 1)]
        const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)))
        for (let x = 0; x < stride; x++) {
          const left = x >= 4 ? line[x - 4] : 0
          const up = previous[x]
          const corner = x >= 4 ? previous[x - 4] : 0
          const p = left + up - corner
          const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left
            : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner
          line[x] = (line[x] + [0, left, up, (left + up) >> 1, paeth][filter]) & 255
        }
        for (let x = 0; x < size; x++) {
          if (line[x * 4 + 3] === 0) continue
          expect([line[x * 4], line[x * 4 + 1], line[x * 4 + 2]]).toEqual([0, 0, 0])
          if (line[x * 4 + 3] > 128) opaque++
        }
        previous = line
      }
      // Enough solid pixels to read as a robot in the menu bar.
      expect(opaque).toBeGreaterThan(size * size / 4)
    }
  })
})

describe('companion panel (CMP-008)', () => {
  it('TC-CMP-CTL-14: opens under the menu-bar robot and closes when you click elsewhere, but not during a dialog', async () => {
    const h = harness()
    h.enable()
    h.trays[0].emit('click')
    // Beside the robot (bottom-right), on its left: robot left edge 1150+274-150.
    expect(h.win.setPosition).toHaveBeenLastCalledWith(1150 + 274 - 150 - 340 - 4, 614 + 270 - 400 - 8)
    expect(h.win.setClosable).toHaveBeenCalledWith(false)
    h.win.emit('blur')
    expect(h.win.hide).toHaveBeenCalledTimes(2)
    let finish!: (value: { response: number }) => void
    h.electron.dialog.showMessageBox.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    h.trays[0].emit('click')
    h.ipc.emit('companion:record', h.page, 'rec-abc123')
    h.win.emit('blur')
    expect(h.win.hide).toHaveBeenCalledTimes(2)
    finish({ response: 1 })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(h.actions()).toEqual([['record', 'rec-abc123']])
  })

  it('TC-CMP-CHAT-HOLD-01: the chat file picker keeps the panel open until the panel is focused again (CMP-023)', () => {
    const h = harness()
    h.enable()
    h.trays[0].emit('click')
    const hides = h.win.hide.mock.calls.length
    // Another page cannot pin the panel open.
    h.ipc.emit('companion:hold-open', { sender: {}, senderFrame: {} }, true)
    h.win.emit('blur')
    expect(h.win.hide).toHaveBeenCalledTimes(hides + 1)
    h.trays[0].emit('click')
    h.ipc.emit('companion:hold-open', h.page, true)
    h.win.emit('blur')
    expect(h.win.hide).toHaveBeenCalledTimes(hides + 1)
    // The picker closed and focus came back: clicking elsewhere hides it again.
    h.win.emit('focus')
    h.win.emit('blur')
    expect(h.win.hide).toHaveBeenCalledTimes(hides + 2)
  })

  it('TC-CMP-CTL-15: only the companion page can ask to record, and an odd request id starts an untitled recording', async () => {
    const h = harness()
    h.enable()
    h.ipc.emit('companion:record', { sender: h.overlays[0].webContents }, 'rec-1')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(h.electron.dialog.showMessageBox).not.toHaveBeenCalled()
    h.ipc.emit('companion:record', h.page, '<script>')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(h.actions()).toEqual([['record']])
  })

  it('TC-CMP-CTL-17: the robot points at the open panel, which sizes itself to its content', () => {
    const h = harness()
    const overlay = h.enable()
    const paints = () => overlay.webContents.send.mock.calls.filter(([channel]: [string]) => channel === 'companion:paint').map(([, state]: [string, any]) => state)
    h.fromOverlay(overlay, 'companion:drag', 'start')
    h.fromOverlay(overlay, 'companion:drag', 'click')
    expect(paints().at(-1).panel).toBe('left')
    h.ipc.emit('companion:resize', h.page, 1200)
    expect(h.win.setContentSize).toHaveBeenLastCalledWith(340, 560)
    h.ipc.emit('companion:resize', { sender: overlay.webContents }, 200)
    expect(h.win.setContentSize).toHaveBeenCalledTimes(1)
    h.win.emit('blur')
    expect(paints().at(-1).panel).toBeNull()
    // The press on the robot that blurred the panel closes it rather than reopening it.
    h.win.show.mockClear()
    h.fromOverlay(overlay, 'companion:drag', 'start')
    h.fromOverlay(overlay, 'companion:drag', 'click')
    expect(h.win.show).not.toHaveBeenCalled()
  })

  it('TC-CMP-CTL-18: settings open only from the robot menu, and a prep bubble opens its cards', () => {
    const h = harness()
    const overlay = h.enable()
    h.menuItem('Settings…').click()
    expect(h.sent.filter(([channel]) => channel === 'companion:view')).toEqual([['companion:view', 'settings']])
    h.ipc.emit('companion:bubble', h.page, 'reminder', 'Exam in 45 min — 3 quick cards', { kind: 'prep', id: 'evt-1', title: 'Exam', starts: Date.now() + 2700_000 })
    h.ipc.emit('companion:bubble-click', { sender: overlay.webContents })
    expect(h.sent.filter(([channel]) => channel === 'companion:view').at(-1)).toEqual(['companion:view', 'prep', 'evt-1'])
    // Only the overlay page can click the bubble.
    const count = h.sent.length
    h.ipc.emit('companion:bubble-click', h.page)
    expect(h.sent.length).toBe(count)
  })

  it('TC-STD-011-IPC: opens the deck list from the menu and the requested deck from the robot bubble', () => {
    const h = harness()
    const overlay = h.enable()
    h.menuItem('Flashcard decks…').click()
    expect(h.sent.filter(([channel]) => channel === 'companion:view').at(-1)).toEqual(['companion:view', 'decks'])
    h.ipc.emit('companion:bubble', h.page, 'reminder', 'New deck: Midterm',
      { kind: 'deck', id: 'deck-1', title: 'Midterm', starts: Date.now() })
    h.ipc.emit('companion:bubble-click', { sender: overlay.webContents })
    expect(h.sent.filter(([channel]) => channel === 'companion:view').at(-1))
      .toEqual(['companion:view', 'decks', 'deck-1'])
  })

  it('TC-CMP-CTL-19: with the robot hidden, a reminder drops from the menu-bar icon once, without focus, and opens the companion', () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      h.enable()
      h.menuItem('Show robot on desktop').click({ checked: false })
      const before = h.overlays.length
      const starts = Date.now() + 15 * 60_000
      h.ipc.emit('companion:bubble', h.page, 'reminder', '✝️ Young Adult Bible Study starts in 15 minutes.', { kind: 'event', id: 'a', title: 'Young Adult Bible Study', starts })
      // The same class imported from a second feed: no second bubble.
      h.ipc.emit('companion:bubble', h.page, 'reminder', '✝️ Young Adult Bible Study starts in 15 minutes.', { kind: 'event', id: 'b', title: 'Young Adult Bible Study', starts })
      expect(h.overlays.length).toBe(before + 1)
      const bubble = h.overlays.at(-1)
      expect(bubble.options).toMatchObject({ focusable: false, frame: false, alwaysOnTop: true, x: 1062, y: 28, width: 300, height: 34 })
      bubble.webContents.emit('did-finish-load')
      expect(bubble.showInactive).toHaveBeenCalled()
      expect(bubble.webContents.send).toHaveBeenCalledWith('tray-bubble:text', '✝️ Young Adult Bible Study · in 15 min')
      h.ipc.emit('companion:tray-bubble-click', h.page)
      expect(h.win.show).not.toHaveBeenCalled()
      h.ipc.emit('companion:tray-bubble-click', { sender: bubble.webContents })
      expect(h.win.show).toHaveBeenCalled()
      // Visible robot: the reminder uses its own bubble, not the menu-bar one.
      h.menuItem('Show robot on desktop').click({ checked: true })
      h.ipc.emit('companion:bubble', h.page, 'reminder', 'Lunch starts in 5 minutes.', { kind: 'event', id: 'c', title: 'Lunch', starts: Date.now() + 300_000 })
      expect(h.overlays.length).toBe(before + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('places the panel left of the robot, or right of it near the left screen edge', () => {
    const overlayAt = (x: number) => ({ x, y: 600, width: 274, height: 270 })
    expect(panelBesideRobot(overlayAt(1150), { width: 340, height: 300 }, primary.workArea)).toEqual({ x: 1150 + 124 - 344, y: 562, side: 'left' })
    expect(panelBesideRobot(overlayAt(0), { width: 340, height: 300 }, primary.workArea)).toEqual({ x: 270, y: 562, side: 'right' })
  })

  it('TC-CMP-CTL-20: with a flashcard up, the open panel sits left of the whole card and the card keeps its place and width', () => {
    const overlayAt = (x: number) => ({ x, y: 600, width: 274, height: 270 })
    // The card spans 12..262 px of the 274 px robot window (robot.css), so the panel ends 4 px before x + 12.
    expect(panelBesideRobot(overlayAt(1150), { width: 340, height: 300 }, primary.workArea, true)).toEqual({ x: 1150 + 12 - 344, y: 562, side: 'left' })
    // No room on the left for both: the panel goes to the robot's right, as before.
    expect(panelBesideRobot(overlayAt(300), { width: 340, height: 300 }, primary.workArea, true)).toEqual({ x: 570, y: 562, side: 'right' })

    const h = harness()
    const overlay = h.enable()
    const open = () => { h.fromOverlay(overlay, 'companion:drag', 'start'); h.fromOverlay(overlay, 'companion:drag', 'click') }
    open()
    expect(h.win.setPosition).toHaveBeenLastCalledWith(1150 + 124 - 344, expect.any(Number))
    // Starting flashcards with the panel open moves the panel clear of the card.
    h.menuItem('Study flashcards').click()
    expect(h.win.setPosition).toHaveBeenLastCalledWith(1150 + 12 - 344, expect.any(Number))
    // Stopping them puts the panel back beside the robot.
    h.menuItem('Stop flashcards').click()
    expect(h.win.setPosition).toHaveBeenLastCalledWith(1150 + 124 - 344, expect.any(Number))

    // The robot window only narrows its bubbles for the panel when no flashcard is showing,
    // so the 250 px card is never pushed past the window's right edge.
    const css = readFileSync(resolve(__dirname, 'robot.css'), 'utf8')
    expect(css).toContain('body[data-panel=left] .bubbles:not(:has(.card:not([hidden]))) { max-width: 150px }')
    expect(css).not.toMatch(/body\[data-panel=left\] \.bubbles \{/)
    expect(css).toMatch(/\.bubbles \.card \{[^}]*width: 250px/)
  })

  it('positions the panel under the icon, or in the top-right corner when the icon is hidden', () => {
    const size = { width: 380, height: 560 }
    expect(panelPosition({ x: 1430, y: 0, width: 24, height: 24 }, size, primary.workArea)).toEqual({ x: 1440 - 380, y: 30 })
    expect(panelPosition({ x: 0, y: 0, width: 0, height: 0 }, size, primary.workArea)).toEqual({ x: 1440 - 380 - 8, y: 31 })
    expect(panelPosition({ x: -500, y: 0, width: 24, height: 24 }, size, primary.workArea)).toEqual({ x: 1052, y: 31 })
    // Windows: the taskbar is at the bottom, so the panel opens above the icon.
    expect(panelPosition({ x: 1000, y: 1040, width: 24, height: 40 }, size, { x: 0, y: 0, width: 1920, height: 1040 }))
      .toEqual({ x: 1012 - 190, y: 1040 - 560 - 6 })
  })
})


describe('transcription bubble (CMP-016)', () => {
  it('updates one bubble from listening to captions without hiding reminder messages', () => {
    const ipc = new EventEmitter()
    const reminder = { textContent: '', hidden: true }
    const live = { textContent: '', hidden: true, scrollTop: 0, scrollHeight: 24 }
    const card = { hidden: true, dataset: {} }
    runInNewContext(readFileSync(new URL('./preload.js', import.meta.url), 'utf8'), {
      require: () => ({ ipcRenderer: ipc }),
      document: { body: { dataset: {} }, querySelector: (selector: string) => selector === '.live' ? live : selector === '.card' ? card : reminder },
      window: { addEventListener() {} },
    })
    const paint = (state: object) => ipc.emit('companion:paint', null, { recording: true, ...state })
    paint({})
    expect(live).toMatchObject({ textContent: 'Listening to your meeting…', hidden: false })
    paint({ caption: 'The validation error increased.', message: 'Class starts soon' })
    expect(live).toMatchObject({ textContent: 'The validation error increased.', hidden: false, scrollTop: 24 })
    paint({ caption: 'The validation error increased.', message: 'Class starts soon', transcriptionBubble: false })
    expect(live).toMatchObject({ textContent: '', hidden: true })
    expect(reminder).toMatchObject({ textContent: 'Class starts soon', hidden: false })
    paint({ recording: false })
    expect(live.hidden).toBe(true)
  })

  it('persists the right-click toggle and keeps receiving captions during recording', () => {
    const h = harness()
    const overlay = h.enable()
    h.state({ enabled: true, recording: true })
    const toggle = h.menuItem('Transcription bubble')
    expect(toggle).toMatchObject({ type: 'checkbox', checked: true })
    toggle.click({ checked: false })
    expect(h.prefs().transcriptionBubble).toBe(false)
    h.ipc.emit('companion:caption', h.page, 'Model complexity')
    expect(overlay.webContents.send).toHaveBeenLastCalledWith('companion:paint',
      expect.objectContaining({ transcriptionBubble: false, recording: true, caption: 'Model complexity' }))
    h.menuItem('Transcription bubble').click({ checked: true })
    expect(overlay.webContents.send).toHaveBeenLastCalledWith('companion:paint',
      expect.objectContaining({ transcriptionBubble: true, recording: true, caption: 'Model complexity' }))
  })
})
