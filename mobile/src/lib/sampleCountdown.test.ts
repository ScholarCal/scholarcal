import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ setEvent: vi.fn(async (_input: unknown) => undefined), endEvent: vi.fn(async (_input: unknown) => undefined) }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios' },
  registerPlugin: () => ({ ...native, addListener: vi.fn(), observeTokens: vi.fn() }),
}))

import { SAMPLE_COUNTDOWN_ID, SAMPLE_COUNTDOWN_MS, endSampleCountdown, previewCountdown } from './liveCountdown'
import { PINNED_COUNTDOWN_KEY } from './pinnedCountdown'

describe('sample countdown (NTF-019)', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); native.endEvent.mockClear(); native.setEvent.mockClear() })

  it('TC-NTF019-07: the sample runs 5 minutes and its cleanup ends only the sample, never another countdown', async () => {
    vi.useFakeTimers()
    const now = Date.parse('2026-11-20T12:00:00Z')
    await previewCountdown(now)
    expect(native.setEvent).toHaveBeenCalledWith(expect.objectContaining({ id: SAMPLE_COUNTDOWN_ID, title: '📚 Sample lecture', starts: now + SAMPLE_COUNTDOWN_MS, assignment: false }))
    native.setEvent.mockClear()
    // A reminder may start a real countdown meanwhile; cleanup must not touch it.
    await vi.advanceTimersByTimeAsync(SAMPLE_COUNTDOWN_MS + 60_000)
    expect(native.endEvent).toHaveBeenCalledExactlyOnceWith({ id: SAMPLE_COUNTDOWN_ID })
    expect(native.setEvent).not.toHaveBeenCalled()
    const swift = readFileSync(join(__dirname, '../../../ios/App/App/NextEventPlugin.swift'), 'utf8')
    expect(swift).toContain('CAPPluginMethod(name: "endEvent"')
    expect(swift).toMatch(/activities where activity\.attributes\.eventID == id/)
  })

  it('TC-NTF019-08: a countdown pinned before the preview is handed back for restore when the sample ends, unless it has started', async () => {
    const now = Date.parse('2026-11-20T12:00:00Z')
    const pin = { id: 'google:lecture', title: 'Physics lecture', starts: now + 60 * 60_000, assignment: false }
    const store = new Map<string, string>([[PINNED_COUNTDOWN_KEY, JSON.stringify(pin)]])
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() })

    await endSampleCountdown(now + 6 * 60_000)
    expect(native.endEvent).toHaveBeenLastCalledWith({ id: SAMPLE_COUNTDOWN_ID, restore: pin })
    // JS never restarts it itself: only the native side knows whether a reminder's countdown is running.
    expect(native.setEvent).not.toHaveBeenCalled()

    await endSampleCountdown(pin.starts + 1)
    expect(native.endEvent).toHaveBeenLastCalledWith({ id: SAMPLE_COUNTDOWN_ID })

    const swift = readFileSync(join(__dirname, '../../../ios/App/App/NextEventPlugin.swift'), 'utf8')
    expect(swift).toMatch(/if ended, !others, let restore = call\.getObject\("restore"\)/)
  })
})
