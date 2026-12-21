import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const load = createRequire(import.meta.url)
const { attachCompanion } = load('./controller.js')
const { createPkcePair, lineReader, handoffSocketPath, serveHandoff, handoffToRunningCompanion } = load('./handoff.js')

const origin = 'https://scholarcal.com'

function harness(dialogChoice = 0) {
  const ipc = new EventEmitter()
  const sent: unknown[][] = []
  const contents: any = Object.assign(new EventEmitter(), { send: (...args: unknown[]) => sent.push(args) })
  contents.mainFrame = { url: origin + '/companion' }
  const win: any = Object.assign(new EventEmitter(), {
    webContents: contents, isDestroyed: () => false, isVisible: () => false, show: vi.fn(), hide: vi.fn(), focus: vi.fn(),
  })
  let template: any[] = []
  const trays: any[] = []
  const paints = vi.fn()
  const windows: any[] = []
  const electron = {
    app: Object.assign(new EventEmitter(), { getPath: () => process.cwd() + '/.does-not-exist', quit: vi.fn() }),
    BrowserWindow: class {
      webContents = Object.assign(new EventEmitter(), { send: paints })
      shown = 0
      constructor() { windows.push(this) }
      setContentProtection() {} setIgnoreMouseEvents() {} setVisibleOnAllWorkspaces() {} setAlwaysOnTop() {} on() {}
      loadFile() {} showInactive() { this.shown++ } hide() {} destroy() {}
    },
    dialog: {
      showMessageBox: vi.fn(async () => ({ response: 1 })),
      showMessageBoxSync: vi.fn(() => dialogChoice),
    },
    ipcMain: { on: (name: string, fn: any) => ipc.on(name, fn), off: (name: string, fn: any) => ipc.off(name, fn) },
    Menu: { buildFromTemplate: (items: any[]) => { template = items; return { popup() {}, items } } },
    nativeImage: { createFromPath: (file: string) => ({ file, template: false, setTemplateImage(v: boolean) { this.template = v } }) },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 800, height: 600 } }) },
    Tray: class extends EventEmitter {
      destroyed = false; image: unknown; setContextMenu = vi.fn(); popUpContextMenu = vi.fn()
      constructor(image: unknown) { super(); this.image = image; trays.push(this) }
      setToolTip() {} destroy() { this.destroyed = true }
    },
  }
  const companion = attachCompanion(win, origin, electron)
  // CMP-025: the standby menu-bar icon from launch; trays[] then holds only real robot trays.
  const standby = trays.shift()
  const event = { sender: contents, senderFrame: contents.mainFrame }
  const state = (value: unknown) => ipc.emit('companion:state', event, value)
  const actions = () => sent.filter(([channel]) => channel === 'companion:action').map(([, action]) => action)
  const recordItem = () => template.find(item => /Record meeting|Stop recording/.test(item.label))
  const requestRecord = (value: unknown, from: unknown = event) => ipc.emit('companion:request-record', from, value)
  const actionCalls = () => sent.filter(([channel]) => channel === 'companion:action').map(([, ...rest]) => rest)
  const insight = (text: string) => ipc.emit('companion:bubble', event, 'insight', text)
  const bubble = (kind: string, text: string) => ipc.emit('companion:bubble', event, kind, text)
  const studyCard = (card: unknown) => ipc.emit('companion:study-card', event, card)
  const pageInput = (action: string) => ipc.emit('companion:study-input', event, action)
  const robotInput = (action: string) => ipc.emit('companion:study-input', { sender: windows[0]?.webContents }, action)
  const studies = () => sent.filter(([channel]) => channel === 'companion:study').map(([, ...rest]) => rest)
  const lastPaint = () => paints.mock.calls.filter(([channel]) => channel === 'companion:paint').at(-1)?.[1]
  const menuItem = (label: string) => { trays[0].emit('right-click'); return trays[0].popUpContextMenu.mock.calls.at(-1)[0].items.find((item: any) => item.label === label) }
  return { companion, standby, state, actions, trays, electron, recordItem, win, actionCalls, requestRecord, insight, bubble, paints, sent, studyCard, robotInput, pageInput, studies, lastPaint, menuItem }
}

describe('companion recording lifecycle', () => {
  beforeEach(() => vi.useRealTimers())

  it('TC-CMP-025-01: the robot is in the menu bar from launch, connecting until the account is ready, with no sign-in of its own', () => {
    const h = harness()
    expect(h.standby).toBeDefined()
    expect(h.standby.destroyed).toBe(false)
    h.standby.emit('right-click')
    const labels = h.standby.popUpContextMenu.mock.calls.at(-1)[0].items.map((item: any) => item.label)
    expect(labels).toContain('Connecting to ScholarCal…')
    expect(labels.join(' ')).not.toMatch(/sign in/i)
    h.state({ enabled: true, recording: false, busy: false })
    expect(h.standby.destroyed).toBe(true)
    expect(h.trays).toHaveLength(1)
    h.state({ enabled: false, recording: false, busy: false })
    expect(h.trays[0].destroyed).toBe(true)
    // Signed out or a lapsed plan: the standby icon comes back rather than vanishing.
    expect(h.trays).toHaveLength(2)
    expect(h.trays[1].destroyed).toBe(false)
  })

  it('TC-CMP-CTL-01: a failed account poll during a recording keeps the recording and still stops it', async () => {
    const h = harness()
    h.state({ enabled: true, recording: true, busy: false })
    // DesktopCompanion reported a failed poll while capture was running.
    h.state({ enabled: false, recording: true, busy: false })
    expect(h.trays[0].destroyed).toBe(false)
    const done = h.companion.finishRecording()
    expect(h.actions()).toContain('stop')
    let settled = false
    void done.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    h.state({ enabled: false, recording: false, busy: false })
    await done
    expect(settled).toBe(true)
    expect(h.trays[0].destroyed).toBe(true)
  })

  it('TC-CMP-CTL-02: "Discard unsaved audio" asks the page to discard and waits until it is idle', async () => {
    const h = harness(1)
    h.state({ enabled: true, recording: true, busy: false })
    const done = h.companion.finishRecording()
    expect(h.actions()).toEqual(['stop'])
    h.state({ enabled: true, recording: true, busy: true })
    // The save failed and the page still holds the audio (needs_retry).
    h.state({ enabled: true, recording: true, busy: false })
    expect(h.electron.dialog.showMessageBoxSync).toHaveBeenCalledTimes(1)
    expect(h.actions()).toEqual(['stop', 'discard'])
    let settled = false
    void done.then(() => { settled = true })
    h.state({ enabled: true, recording: true, busy: true })
    await Promise.resolve()
    expect(settled).toBe(false)
    h.state({ enabled: true, recording: false, busy: false })
    await done
    expect(settled).toBe(true)
  })

  it('TC-CMP-CTL-04: clicking the tray robot opens the companion; right-click shows the menu', () => {
    const h = harness()
    h.state({ enabled: true, recording: false, busy: false })
    const tray = h.trays[0]
    expect(tray.image.file).toMatch(process.platform === 'darwin' ? /robotTemplate\.png$/ : /robot\.png$/)
    h.win.show.mockClear()
    tray.emit('click')
    expect(h.win.show).toHaveBeenCalledTimes(1)
    expect(h.win.focus).toHaveBeenCalled()
    expect(tray.popUpContextMenu).not.toHaveBeenCalled()
    // A context menu attached with setContextMenu would take over the left click on macOS.
    expect(tray.setContextMenu).not.toHaveBeenCalled()
    tray.emit('right-click')
    expect(tray.popUpContextMenu).toHaveBeenCalledTimes(1)
    const labels = tray.popUpContextMenu.mock.calls[0][0].items.map((item: any) => item.label)
    expect(labels).toEqual(expect.arrayContaining(['Open agenda and chat', 'Record meeting…', 'Show robot on desktop', 'Quit companion']))
    // CMP-003: the panel and the floating robot are named for what they do, not both "companion".
    expect(labels).not.toEqual(expect.arrayContaining(['Open companion']))
    expect(labels).not.toEqual(expect.arrayContaining(['Show companion']))
    // STD-007: "Study flashcards" is in the menu; it studies on the robot (TC-STD-007-09).
    expect(labels).toContain('Study flashcards')
  })

  it('TC-STD-007-09 "Study flashcards" puts a card by the robot with no panel; click flips, right-click asks for the next', () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      h.state({ enabled: true, recording: false, busy: false })
      h.win.show.mockClear()
      h.menuItem('Study flashcards').click()
      expect(h.win.show).not.toHaveBeenCalled()
      expect(h.studies()).toEqual([['start']])
      h.studyCard({ front: 'Kinetic energy', back: 'KE = ½ m v²', label: 'PHYS 211', index: 0, total: 2 })
      expect(h.lastPaint().study).toEqual({ front: 'Kinetic energy', back: 'KE = ½ m v²', label: 'PHYS 211', index: 0, total: 2, flipped: false })
      h.robotInput('flip')
      expect(h.lastPaint().study.flipped).toBe(true)
      h.robotInput('next')
      expect(h.studies().at(-1)).toEqual(['next', true, 0])
      // A second right-click before the next card arrives is ignored.
      h.robotInput('next')
      h.robotInput('flip')
      expect(h.studies().filter(([action]) => action === 'next')).toHaveLength(1)
      h.studyCard({ front: 'Entropy', back: 'Disorder.', label: 'CHEM', index: 1, total: 2 })
      expect(h.lastPaint().study).toMatchObject({ front: 'Entropy', flipped: false })
      // A note never pops up over the card.
      h.bubble('study', '💡 A note')
      expect(h.lastPaint().message).toBe('')
      // The menu offers Stop; the page is told.
      h.menuItem('Stop flashcards').click()
      expect(h.studies().at(-1)).toEqual(['stop'])
      expect(h.lastPaint().study).toBeNull()

      // The deck finishing shows a closing line that goes away by itself.
      h.menuItem('Study flashcards').click()
      h.studyCard({ done: 'Done: 2 reviewed. Nice work.' })
      expect(h.lastPaint().study).toEqual({ done: 'Done: 2 reviewed. Nice work.', flipped: false })
      h.robotInput('next')
      expect(h.studies().at(-1)).toEqual(['start'])
      vi.advanceTimersByTime(6_000)
      expect(h.lastPaint().study).toBeNull()

      // Starting a recording closes the card; only the robot window can flip it.
      h.menuItem('Study flashcards').click()
      h.studyCard({ front: 'A', back: 'B', label: '', index: 0, total: 1 })
      h.pageInput('flip')
      expect(h.lastPaint().study.flipped).toBe(false)
      h.state({ enabled: true, recording: true, busy: false })
      expect(h.lastPaint().study).toBeNull()
      expect(h.menuItem('Study flashcards').enabled).toBe(false)

      // A recording in the browser ends flashcards too.
      h.state({ enabled: true, recording: false, busy: false })
      h.menuItem('Study flashcards').click()
      h.studyCard({ front: 'A', back: 'B', label: '', index: 0, total: 1 })
      h.state({ enabled: true, recording: false, busy: false, observingRecording: true })
      expect(h.lastPaint().study).toBeNull()
      expect(h.studies().at(-1)).toEqual(['stop'])
      expect(h.menuItem('Study flashcards').enabled).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('TC-STD-011-CLASH: opening the decks ends the robot study card; the card has a Decks button', () => {
    const h = harness()
    h.state({ enabled: true, recording: false, busy: false })
    h.menuItem('Study flashcards').click()
    h.studyCard({ front: 'Kinetic energy', back: 'KE', label: 'PHYS', index: 0, total: 2 })
    expect(h.lastPaint().study).toBeTruthy()
    h.robotInput('decks')
    expect(h.lastPaint().study).toBeNull()
    expect(h.studies().at(-1)).toEqual(['stop'])
    expect(h.sent.filter(([channel]) => channel === 'companion:view').at(-1)).toEqual(['companion:view', 'decks'])
    // The menu path also ends a study session before showing the decks.
    h.menuItem('Study flashcards').click()
    h.studyCard({ front: 'Entropy', back: 'Disorder', label: 'CHEM', index: 0, total: 1 })
    h.menuItem('Flashcard decks…').click()
    expect(h.lastPaint().study).toBeNull()
  })
  it('TC-STD-012-POP: a study pop-up shows a flippable card that leaves on its own and makes way for the panel', () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      h.state({ enabled: true, recording: false, busy: false })
      h.win.hide?.()
      h.bubble('study', '💡 Stacks are LIFO')
      expect(h.studies().at(-1)).toEqual(['start'])
      h.studyCard({ front: 'LIFO?', back: 'Stack', label: 'DS', index: 0, total: 3 })
      expect(h.lastPaint().study).toMatchObject({ front: 'LIFO?' })
      vi.advanceTimersByTime(46_000)
      expect(h.lastPaint().study).toBeNull()
      h.bubble('study', '💡 Queues are FIFO')
      h.studyCard({ front: 'FIFO?', back: 'Queue', label: 'DS', index: 0, total: 3 })
      h.menuItem('Open agenda and chat').click()
      expect(h.lastPaint().study).toBeNull()
    } finally { vi.useRealTimers() }
  })
  it('TC-CMP-CTL-05: ships a robot template icon for the macOS menu bar and a colour robot for Windows', async () => {
    const size = (file: string) => { const b = readFileSync(resolve(__dirname, file)); return [b.readUInt32BE(16), b.readUInt32BE(20)] }
    expect(size('robotTemplate.png')).toEqual([18, 18])
    expect(size('robotTemplate@2x.png')).toEqual([36, 36])
    expect(size('robot.png')).toEqual([32, 32])
    const controller = readFileSync(resolve(__dirname, 'controller.js'), 'utf8')
    expect(controller).toContain("mac ? 'robotTemplate.png' : 'robot.png'")
    expect(controller).toContain('icon.setTemplateImage(true)')
  })

  it('TC-CMP-CTL-03: computer-audio capture is granted once, only after the user confirms a tray recording', async () => {
    const h = harness()
    expect(h.companion.consumeCaptureGrant()).toBe(false)
    h.state({ enabled: true, recording: false, busy: false })
    expect(h.companion.consumeCaptureGrant()).toBe(false)
    await h.recordItem().click()
    expect(h.actions()).toEqual(['record'])
    // startRecording reports busy while the meeting is created, before capture.
    h.state({ enabled: true, recording: false, busy: true })
    h.state({ enabled: true, recording: true, busy: true })
    expect(h.companion.consumeCaptureGrant()).toBe(true)
    expect(h.companion.consumeCaptureGrant()).toBe(false)
    h.state({ enabled: true, recording: false, busy: false })
    // A startup that fails back to idle revokes an unused grant.
    await h.recordItem().click()
    h.state({ enabled: true, recording: false, busy: true })
    h.state({ enabled: true, recording: false, busy: false })
    expect(h.companion.consumeCaptureGrant()).toBe(false)
    h.electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 })
    await h.recordItem().click()
    expect(h.companion.consumeCaptureGrant()).toBe(false)
  })
})

describe('companion handoff', () => {
  it('TC-CMP-HO-01: the PKCE challenge is the S256 hash of a fresh verifier', async () => {
    const { createHash } = await import('node:crypto')
    const a = createPkcePair()
    const b = createPkcePair()
    expect(a.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a.challenge).toBe(createHash('sha256').update(a.verifier).digest('base64url'))
    expect(a.verifier).not.toBe(b.verifier)
  })

  it('TC-CMP-HO-02: reads newline-delimited messages and stops at the size cap or end', async () => {
    const stream: any = Object.assign(new EventEmitter(), { destroy: vi.fn() })
    const next = lineReader(stream, 32)
    stream.emit('data', '{"pair":true}\n{"co')
    expect(await next(10)).toBe('{"pair":true}')
    stream.emit('data', 'de":"x"}\n')
    expect(await next(10)).toBe('{"code":"x"}')
    expect(await next(5)).toBeNull()
    stream.emit('data', 'y'.repeat(40))
    expect(stream.destroy).toHaveBeenCalled()
    expect(await next(5)).toBeNull()
  })
})

describe('handoff to a running companion', () => {
  const net = load('node:net')
  let n = 0
  // Unix sockets live inside the profile directory, so it must exist (pipes on Windows need none).
  const socketPath = () => {
    const { mkdtempSync } = load('node:fs')
    const { tmpdir } = load('node:os')
    return handoffSocketPath(process.platform === 'win32' ? 'test-' + process.pid + '-' + (++n) + '-' + Math.random() : mkdtempSync(tmpdir() + '/sc-ho-'))
  }

  function desktop() {
    const out: string[] = []
    const inbox: string[] = []
    const waiters: Array<(v: string | null) => void> = []
    return {
      out,
      write: (line: string) => out.push(line.trim()),
      reply: (line: string) => { const w = waiters.shift(); if (w) w(line); else inbox.push(line) },
      next: () => new Promise<string | null>(resolve => { const v = inbox.shift(); if (v !== undefined) resolve(v); else waiters.push(resolve) }),
    }
  }

  it('TC-CMP-HO-03: the code is requested only after the running companion settles its recording', async () => {
    const path = socketPath()
    let settle!: () => void
    const settled = new Promise<void>(resolve => { settle = resolve })
    const delivered: any[] = []
    const server = serveHandoff({ net, socketPath: path, prepare: async () => { await settled; return 'ready' }, deliver: (p: any) => delivered.push(p) })
    await new Promise(resolve => server.once('listening', resolve))
    const d = desktop()
    const done = handoffToRunningCompanion({ net, socketPath: path, userId: 'bob', issuedAt: 1, next: d.next, write: d.write })
    await new Promise(resolve => setTimeout(resolve, 50))
    // Still saving or deciding: no challenge yet, so no code can be minted.
    expect(d.out).toEqual([])
    settle()
    while (!d.out.length) await new Promise(resolve => setTimeout(resolve, 5))
    const { challenge } = JSON.parse(d.out[0])
    d.reply(JSON.stringify({ code: 'c'.repeat(43) }))
    expect(await done).toBe(true)
    while (!delivered.length) await new Promise(resolve => setTimeout(resolve, 5))
    const { createHash } = await import('node:crypto')
    expect(delivered[0]).toMatchObject({ userId: 'bob', issuedAt: 1, code: 'c'.repeat(43) })
    expect(createHash('sha256').update(delivered[0].verifier).digest('base64url')).toBe(challenge)
    server.close()
  })

  it('TC-CMP-HO-04: a companion already signed in to the account skips the handoff', async () => {
    const path = socketPath()
    const server = serveHandoff({ net, socketPath: path, prepare: async () => 'skip', deliver: vi.fn() })
    await new Promise(resolve => server.once('listening', resolve))
    const d = desktop()
    expect(await handoffToRunningCompanion({ net, socketPath: path, userId: 'bob', issuedAt: 1, next: d.next, write: d.write })).toBe(false)
    expect(d.out).toEqual(['{"skip":true}'])
    server.close()
  })
})

describe('companion host hardening (source)', () => {
  const main = readFileSync(resolve(__dirname, 'main.js'), 'utf8')
  const plist = readFileSync(resolve(__dirname, 'build/entitlements.mac.plist'), 'utf8')

  it('TC-CMP-SEC-01: denies new windows and off-origin navigation in the host window', () => {
    expect(main).toMatch(/setWindowOpenHandler\([\s\S]*?action: 'deny'/)
    expect(main).toMatch(/protocol === 'https:'\) void shell\.openExternal/)
    expect(main).toMatch(/'will-navigate'[\s\S]*?if \(target !== origin\) event\.preventDefault\(\)/)
  })

  it('TC-CMP-SEC-02: grants Windows loopback capture only through the tray confirmation', () => {
    expect(main).toMatch(/process\.platform !== 'win32' \|\| !companion\?\.consumeCaptureGrant\(\)\) return callback\(\{\}\)/)
  })

  it('TC-CMP-SEC-05: the desktop waits for a settled companion and skips when already connected', () => {
    const launcher = readFileSync(resolve(__dirname, '../electron/launchCompanion.js'), 'utf8')
    expect(launcher).toContain('await firstLine(child.stdout, 30 * 60_000)')
    expect(launcher).toContain('if (answer?.skip === true) { atLogin(true); return }')
    expect(main).toContain("const primary = app.requestSingleInstanceLock(payload?.pair ? { pair: true } : payload)")
  })

  it('TC-CMP-SEC-03: redeems with the PKCE verifier and the Sec- header only', () => {
    expect(main).toContain("'Sec-ScholarCal-Companion': '1'")
    expect(main).toContain('JSON.stringify({ code: payload.code, verifier: payload.verifier })')
    expect(main).not.toContain('x-scholarcal-companion')
  })

  it('TC-CMP-SEC-04: keeps only the macOS entitlements the companion needs', () => {
    const keys = [...plist.matchAll(/<key>([^<]+)<\/key>/g)].map(m => m[1])
    expect(keys).toEqual([
      'com.apple.security.cs.allow-jit',
      'com.apple.security.cs.allow-unsigned-executable-memory',
      'com.apple.security.network.client',
      'com.apple.security.device.audio-input',
    ])
  })
})

describe('agent recording requests (CMP-REC-003)', () => {
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))
  const soon = () => new Date(Date.now() + 120_000).toISOString()

  it('TC-CMP-REC-CTL-01: shows the consent dialog naming the agent and title; Start accepts and grants capture once', async () => {
    const h = harness()
    h.state({ enabled: true, recording: false, busy: false })
    h.requestRecord({ id: 'req-1', title: 'Design review', requester: 'Warden', expiresAt: soon() })
    await flush()
    expect(h.electron.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Warden asks to record \u201cDesign review\u201d \u2014 Start?',
      buttons: ['Cancel', 'Start'],
    }))
    expect(h.actionCalls()).toEqual([['record-request-accepted', 'req-1']])
    expect(h.companion.consumeCaptureGrant()).toBe(true)
  })

  it('TC-CMP-REC-CTL-02: Cancel declines and never starts a recording', async () => {
    const h = harness()
    h.electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 })
    h.state({ enabled: true, recording: false, busy: false })
    h.requestRecord({ id: 'req-2', title: 'Standup', requester: 'Warden', expiresAt: soon() })
    await flush()
    expect(h.actionCalls()).toEqual([['record-request-declined', 'req-2']])
    expect(h.actions()).not.toContain('record')
    expect(h.companion.consumeCaptureGrant()).toBe(false)
  })

  it('TC-CMP-REC-CTL-03: ignores untrusted senders; before the tray is up or while recording it asks the page to retry later', async () => {
    const h = harness()
    h.requestRecord({ id: 'req-3', title: 'x', expiresAt: soon() })
    h.state({ enabled: true, recording: false, busy: false })
    h.requestRecord({ id: 'req-4', title: 'x', expiresAt: soon() }, { sender: {}, senderFrame: { url: 'https://evil.example' } })
    h.state({ enabled: true, recording: true, busy: false })
    h.requestRecord({ id: 'req-5', title: 'x', expiresAt: soon() })
    await flush()
    expect(h.electron.dialog.showMessageBox).not.toHaveBeenCalled()
    expect(h.actionCalls()).toEqual([['record-request-unavailable', 'req-3'], ['record-request-unavailable', 'req-5']])
  })

  it('TC-CMP-REC-CTL-04: Start clicked after the request expired never grants capture', async () => {
    const h = harness()
    h.state({ enabled: true, recording: false, busy: false })
    const expiresAt = new Date(Date.now() + 50).toISOString()
    h.electron.dialog.showMessageBox.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({ response: 1 }), 80)))
    h.requestRecord({ id: 'req-6', title: 'Sync', expiresAt })
    await new Promise(resolve => setTimeout(resolve, 120))
    expect(h.actionCalls()).toEqual([['record-request-unavailable', 'req-6']])
    expect(h.companion.consumeCaptureGrant()).toBe(false)
    // An already-expired request never opens the dialog at all.
    h.requestRecord({ id: 'req-7', title: 'Sync', expiresAt: new Date(Date.now() - 1).toISOString() })
    await flush()
    expect(h.electron.dialog.showMessageBox).toHaveBeenCalledTimes(1)
  })
})

describe('Mac reminder surfaces', () => {
  it('counts down locally, updates recording controls, and clears expired and disposed timers', () => {
    vi.useFakeTimers()
    try {
      const { attachMacCountdown } = load('./mac-countdown.js')
      class Item { constructor(properties: object) { Object.assign(this, properties) } }
      class TouchBar {
        static TouchBarLabel = Item
        static TouchBarButton = Item
        constructor(public options: { items: any[] }) {}
      }
      const win = { setTouchBar: vi.fn(), isDestroyed: () => false }
      const tray = { setTitle: vi.fn(), setToolTip: vi.fn() }
      const record = vi.fn()
      const bar = attachMacCountdown(win, tray, TouchBar, record)
      const [label, button] = win.setTouchBar.mock.calls[0][0].options.items
      const event = { title: 'Robotics club', starts: Date.now() + 61_000 }
      bar.update(event, false, false)
      expect(label.label).toBe('🗓️ 2m · Robotics club')
      expect(label.accessibilityLabel).toBe('Robotics club, in 2 minutes')
      button.click()
      expect(record).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(1000)
      expect(tray.setTitle).toHaveBeenLastCalledWith('1m', { fontType: 'monospacedDigit' })
      // CMP-022: a recording replaces the countdown with its own running time.
      bar.update(event, true, true)
      expect(button).toMatchObject({ label: 'Stop recording', enabled: false })
      expect(label.label).toBe('● Recording')
      expect(tray.setTitle).toHaveBeenLastCalledWith('● REC', { fontType: 'monospacedDigit' })
      vi.advanceTimersByTime(60_000)
      expect(label).toMatchObject({ label: '● Recording · 1m', accessibilityLabel: 'ScholarCal is recording, 1 minute' })
      expect(tray.setTitle).toHaveBeenLastCalledWith('● 1m', { fontType: 'monospacedDigit' })
      bar.update(event, true, false)
      vi.advanceTimersByTime(120_000)
      expect(tray.setTitle).toHaveBeenLastCalledWith('● 3m', { fontType: 'monospacedDigit' })
      expect(button.enabled).toBe(true)
      // Stopping returns to the (now expired) countdown and resets the clock.
      bar.update(event, false, false)
      expect(label.label).toBe('ScholarCal')
      expect(tray.setToolTip).toHaveBeenLastCalledWith('ScholarCal companion')
      bar.update({ ...event, starts: Date.now() + 120_000 }, false, false)
      bar.dispose()
      expect(win.setTouchBar).toHaveBeenLastCalledWith(null)
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })
})

it('delivers a native Mac reminder, replaces the previous card, and opens only the current reminder', () => {
  const { macReminders } = load('./mac-reminders.js')
  const alerts: FakeNotification[] = []
  class FakeNotification extends EventEmitter {
    static isSupported = () => true
    show = vi.fn()
    close = vi.fn(() => this.emit('close'))
    constructor(public options: { title: string; body: string; silent: boolean }) {
      super()
      alerts.push(this)
    }
  }
  const open = vi.fn()
  const center = macReminders(FakeNotification, open)
  const card = { kind: 'event', id: 'lab', title: 'Community garden walk', starts: Date.now() + 3600_000 }
  center.show(card)
  expect(alerts[0].options).toMatchObject({ title: '🗓️ Community garden walk', silent: true })
  expect(alerts[0].options.body).toMatch(/\d{1,2}:\d{2}/)
  expect(alerts[0].options.body).not.toContain(card.title)
  const later = { ...card, starts: card.starts + 60000 }
  center.show(later)
  expect(alerts[0].close).toHaveBeenCalledOnce()
  alerts[0].emit('click')
  expect(open).not.toHaveBeenCalled()
  alerts[1].emit('click')
  expect(open).toHaveBeenCalledWith(later)
  center.show({ ...card, kind: 'task' })
  expect(alerts[2].options.body).toMatch(/^Due /)
  center.show({ ...card, starts: 0 })
  expect(alerts).toHaveLength(3)
  center.test()
  expect(alerts[3].options.title).toBe('ScholarCal test')
  center.clear()
  expect(alerts[2].close).toHaveBeenCalledOnce()
  expect(alerts[3].close).toHaveBeenCalledOnce()
})

it('shows browser-recorded insights without claiming the browser recording controls', () => {
  vi.useFakeTimers()
  try {
    const h = harness()
    h.state({ enabled: true, recording: false, observingRecording: true })
    h.insight('Regularization')
    expect(h.paints).toHaveBeenLastCalledWith('companion:paint',
      expect.objectContaining({ message: 'Regularization', recording: false }))
    expect(h.recordItem().label).toBe('Record meeting…')
    h.state({ enabled: true, recording: false, observingRecording: false })
    h.insight('Stale observation')
    expect(h.paints).not.toHaveBeenLastCalledWith('companion:paint',
      expect.objectContaining({ message: 'Stale observation' }))
  } finally {
    vi.useRealTimers()
  }
})

it('TC-STD-007-03 the robot says a study note in its bubble, never while recording or over another bubble, and can be switched off', () => {
  vi.useFakeTimers()
  try {
    const h = harness()
    const note = (text: string) => h.bubble('study', text)
    h.state({ enabled: true, recording: false, busy: false })
    // STD-012: with the panel open the note is text (a hidden panel gets a flippable card instead, TC-STD-012-POP).
    h.win.isVisible = () => true
    note('💡 Kinetic energy: KE = ½ m v²')
    expect(h.paints).toHaveBeenLastCalledWith('companion:paint', expect.objectContaining({ message: '💡 Kinetic energy: KE = ½ m v²' }))
    // Another note does not replace the one showing.
    note('💡 Entropy: a measure of disorder')
    expect(h.paints).not.toHaveBeenLastCalledWith('companion:paint', expect.objectContaining({ message: '💡 Entropy: a measure of disorder' }))
    vi.advanceTimersByTime(26_000)
    h.state({ enabled: true, recording: true, busy: false })
    note('💡 While recording')
    expect(h.paints).not.toHaveBeenLastCalledWith('companion:paint', expect.objectContaining({ message: '💡 While recording' }))
    // Nor while the browser records a meeting and the robot shows its live insights.
    h.state({ enabled: true, recording: false, observingRecording: true, busy: false })
    note('💡 While the browser records')
    expect(h.paints).not.toHaveBeenLastCalledWith('companion:paint', expect.objectContaining({ message: '💡 While the browser records' }))
    h.state({ enabled: true, recording: false, busy: false })
    h.trays[0].emit('right-click')
    const toggle = h.trays[0].popUpContextMenu.mock.calls.at(-1)[0].items.find((item: any) => item.label === 'Pop up notes')
    expect(toggle.checked).toBe(true)
    toggle.click({ checked: false })
    note('💡 Switched off')
    expect(h.paints).not.toHaveBeenLastCalledWith('companion:paint', expect.objectContaining({ message: '💡 Switched off' }))
  } finally {
    vi.useRealTimers()
  }
})
