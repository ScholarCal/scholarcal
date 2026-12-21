import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DrawingScene } from './drawing'
import {
  DrawingSaveController,
  sceneFingerprint,
  type DrawingSaveResult,
  type DrawingSaveState,
} from './drawingSync'

/**
 * PERF-010: the drawing surface wrote the whole scene on every Excalidraw
 * onChange — selection, scroll and cursor moves included — with overlapping
 * requests sharing one expected_version, and kept writing after a 409.
 */

function el(id: string, version = 1, versionNonce = 1, extra: Record<string, unknown> = {}) {
  return { id, type: 'rectangle', version, versionNonce, isDeleted: false, ...extra }
}

function scene(elements: unknown[], appState: Record<string, unknown> = {}, files?: Record<string, unknown>): DrawingScene {
  return { elements, appState, ...(files ? { files } : {}) }
}

describe('sceneFingerprint', () => {
  it('TC-DRWSYNC-01: ignores selection, scroll, zoom and cursor noise', () => {
    const base = scene([el('a')], { viewBackgroundColor: '#fff' })
    const noisy = scene([el('a')], {
      viewBackgroundColor: '#fff',
      selectedElementIds: { a: true },
      scrollX: 120,
      scrollY: -40,
      zoom: { value: 2 },
      cursorButton: 'down',
      activeTool: { type: 'freedraw' },
    })
    expect(sceneFingerprint(noisy)).toBe(sceneFingerprint(base))
  })

  it('TC-DRWSYNC-02: changes when an element is edited, added, deleted or reordered', () => {
    const base = sceneFingerprint(scene([el('a'), el('b')]))
    expect(sceneFingerprint(scene([el('a', 2, 7), el('b')]))).not.toBe(base)
    expect(sceneFingerprint(scene([el('a', 1, 9), el('b')]))).not.toBe(base)
    expect(sceneFingerprint(scene([el('a'), el('b'), el('c')]))).not.toBe(base)
    expect(sceneFingerprint(scene([el('a'), el('b', 1, 1, { isDeleted: true })]))).not.toBe(base)
    expect(sceneFingerprint(scene([el('b'), el('a')]))).not.toBe(base)
  })

  it('TC-DRWSYNC-03: changes with persisted settings and file references, not inlined bytes', () => {
    const base = sceneFingerprint(scene([el('a')], { viewBackgroundColor: '#fff' }, { f1: { id: 'f1' } }))
    expect(sceneFingerprint(scene([el('a')], { viewBackgroundColor: '#000' }, { f1: { id: 'f1' } }))).not.toBe(base)
    expect(sceneFingerprint(scene([el('a')], { viewBackgroundColor: '#fff' }, { f1: { id: 'f1' }, f2: { id: 'f2' } }))).not.toBe(base)
    expect(sceneFingerprint(scene([el('a')], { viewBackgroundColor: '#fff' }, { f1: { id: 'f1', dataURL: 'data:x' } }))).toBe(base)
  })

  it('TC-DRWSYNC-04: falls back to content for elements without version metadata', () => {
    const a = sceneFingerprint(scene([{ type: 'rectangle', x: 1 }]))
    const b = sceneFingerprint(scene([{ type: 'rectangle', x: 2 }]))
    expect(a).not.toBe(b)
  })
})

type Deferred = { resolve: (r: DrawingSaveResult) => void; scene: DrawingScene; expectedVersion: number; extras: Record<string, unknown> }

function harness(initial: { version?: number; scene?: DrawingScene } = {}) {
  const calls: Deferred[] = []
  const states: DrawingSaveState[] = []
  const send = vi.fn((s: DrawingScene, expectedVersion: number, extras: Record<string, unknown>) =>
    new Promise<DrawingSaveResult>((resolve) => { calls.push({ resolve, scene: s, expectedVersion, extras }) }))
  const controller = new DrawingSaveController({
    send,
    debounceMs: 1000,
    initialVersion: initial.version ?? 3,
    initialScene: initial.scene ?? scene([el('a')]),
    onStateChange: (state) => states.push(state),
  })
  return { controller, send, calls, states }
}

const flushMicrotasks = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

describe('DrawingSaveController', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('TC-DRWSYNC-05: does not write a scene identical to the one loaded or last saved', async () => {
    const { controller, send } = harness()
    controller.queue(scene([el('a')], { selectedElementIds: { a: true }, scrollX: 50 }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(send).not.toHaveBeenCalled()
  })

  it('TC-DRWSYNC-06: debounces a burst of edits into one write of the newest scene', async () => {
    const { controller, send, calls } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(500)
    controller.queue(scene([el('a', 3)]))
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(1)
    expect((calls[0].scene.elements[0] as { version: number }).version).toBe(3)
    expect(calls[0].expectedVersion).toBe(3)
  })

  it('TC-DRWSYNC-07: never overlaps writes, and sends only the newest pending scene with the fresh version', async () => {
    const { controller, send, calls } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(1)

    // Edits arrive while the first write is in flight.
    controller.queue(scene([el('a', 3)]))
    controller.queue(scene([el('a', 4)]))
    controller.queue(scene([el('a', 5)]))
    await vi.advanceTimersByTimeAsync(5000)
    expect(send).toHaveBeenCalledTimes(1)

    calls[0].resolve({ kind: 'ok', version: 4 })
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(2)
    expect((calls[1].scene.elements[0] as { version: number }).version).toBe(5)
    expect(calls[1].expectedVersion).toBe(4)
  })

  it('TC-DRWSYNC-08: a conflict suspends all further writes until resolved', async () => {
    const { controller, send, calls, states } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(1000)
    calls[0].resolve({ kind: 'conflict' })
    await flushMicrotasks()
    expect(states.at(-1)).toBe('conflict')
    expect(controller.isConflicted).toBe(true)

    controller.queue(scene([el('a', 3)]))
    controller.queue(scene([el('a', 4)]))
    await vi.advanceTimersByTimeAsync(10_000)
    await controller.flush()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('TC-DRWSYNC-09: overwrite after a conflict sends the newest local scene against the server version', async () => {
    const { controller, send, calls } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(1000)
    calls[0].resolve({ kind: 'conflict' })
    await flushMicrotasks()
    controller.queue(scene([el('a', 6)]))

    const done = controller.overwrite(9)
    await flushMicrotasks()
    expect(send).toHaveBeenCalledTimes(2)
    expect(calls[1].expectedVersion).toBe(9)
    expect((calls[1].scene.elements[0] as { version: number }).version).toBe(6)
    calls[1].resolve({ kind: 'ok', version: 10 })
    await done
    expect(controller.isConflicted).toBe(false)
    expect(controller.version).toBe(10)
  })

  it('TC-DRWSYNC-10: overwrite with no pending edits still resends the conflicted scene', async () => {
    const { controller, send, calls } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(1000)
    calls[0].resolve({ kind: 'conflict' })
    await flushMicrotasks()

    void controller.overwrite(5)
    await flushMicrotasks()
    expect(send).toHaveBeenCalledTimes(2)
    expect((calls[1].scene.elements[0] as { version: number }).version).toBe(2)
  })

  it('TC-DRWSYNC-11: reset (reload latest) drops local pending edits and clears the latch', async () => {
    const { controller, send, calls } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(1000)
    calls[0].resolve({ kind: 'conflict' })
    await flushMicrotasks()
    controller.queue(scene([el('a', 3)]))

    const latest = scene([el('a', 7), el('z')])
    controller.reset(12, latest)
    expect(controller.isConflicted).toBe(false)
    // The remounted editor reports the loaded scene back; that is not an edit.
    controller.queue(scene([el('a', 7), el('z')], { scrollX: 3 }))
    await vi.advanceTimersByTimeAsync(5000)
    expect(send).toHaveBeenCalledTimes(1)

    controller.queue(scene([el('a', 8), el('z')]))
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledTimes(2)
    expect(calls[1].expectedVersion).toBe(12)
  })

  it('TC-DRWSYNC-12: flush writes pending edits immediately (unmount / tab hidden)', async () => {
    const { controller, send, calls } = harness()
    controller.queue(scene([el('a', 2)]))
    const flushed = controller.flush()
    await flushMicrotasks()
    expect(send).toHaveBeenCalledTimes(1)
    calls[0].resolve({ kind: 'ok', version: 4 })
    await flushed
    expect(controller.version).toBe(4)
    await vi.advanceTimersByTimeAsync(5000)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('TC-DRWSYNC-13: flush during an in-flight write sends the remainder right after it settles', async () => {
    const { controller, send, calls } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(1000)
    controller.queue(scene([el('a', 3)]))
    const flushed = controller.flush()
    expect(send).toHaveBeenCalledTimes(1)
    calls[0].resolve({ kind: 'ok', version: 4 })
    await flushMicrotasks()
    expect(send).toHaveBeenCalledTimes(2)
    calls[1].resolve({ kind: 'ok', version: 5 })
    await flushed
    expect(controller.version).toBe(5)
  })

  it('TC-DRWSYNC-14: a failed write is retained and retried with the next edit or flush, not in a loop', async () => {
    const { controller, send, calls, states } = harness()
    controller.queue(scene([el('a', 2)]))
    await vi.advanceTimersByTimeAsync(1000)
    calls[0].resolve({ kind: 'error', message: 'boom' })
    await flushMicrotasks()
    expect(states.at(-1)).toBe('error')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(send).toHaveBeenCalledTimes(1)

    void controller.flush()
    await flushMicrotasks()
    expect(send).toHaveBeenCalledTimes(2)
    expect((calls[1].scene.elements[0] as { version: number }).version).toBe(2)
  })

  it('TC-DRWSYNC-15: saveNow forces a write with extras even if elements look unchanged', async () => {
    const { controller, send, calls } = harness()
    const done = controller.saveNow(scene([el('a')]), { source_pdf_name: 'x.pdf', page_count: 2 })
    await flushMicrotasks()
    expect(send).toHaveBeenCalledTimes(1)
    expect(calls[0].extras).toEqual({ source_pdf_name: 'x.pdf', page_count: 2 })
    calls[0].resolve({ kind: 'ok', version: 4 })
    await expect(done).resolves.toEqual({ kind: 'ok', version: 4 })
  })

  it('TC-DRWSYNC-16: an edit that returns to the saved content cancels the pending write', async () => {
    const { controller, send } = harness()
    controller.queue(scene([el('a', 2)]))
    controller.queue(scene([el('a')]))
    await vi.advanceTimersByTimeAsync(5000)
    expect(send).not.toHaveBeenCalled()
  })
})
