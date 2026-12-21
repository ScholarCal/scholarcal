import { describe, expect, it, vi } from 'vitest'
import { COMPANION_POLL_MS, decideCompanionPoll } from './companionPoll'
import { discardUnsavedRecording } from './discardRecording'

describe('companion account poll (CMP-001)', () => {
  it('TC-CMP-POLL-01: a network or server error keeps the current state and backs off', () => {
    const first = decideCompanionPoll({ kind: 'network' }, 'u', 0)
    expect(first.enabled).toBeUndefined()
    expect(first.delayMs).toBeGreaterThan(COMPANION_POLL_MS)
    const second = decideCompanionPoll({ kind: 'http', status: 503 }, 'u', first.failures)
    expect(second.enabled).toBeUndefined()
    expect(second.delayMs).toBeGreaterThan(first.delayMs)
    expect(decideCompanionPoll({ kind: 'network' }, 'u', 50).delayMs).toBe(10 * 60_000)
  })

  it('TC-CMP-POLL-02: only a definitive answer changes whether the companion is enabled', () => {
    expect(decideCompanionPoll({ kind: 'ok', userId: 'u' }, 'u', 3)).toMatchObject({ enabled: true, failures: 0, delayMs: COMPANION_POLL_MS })
    expect(decideCompanionPoll({ kind: 'ok', userId: 'other' }, 'u', 0).enabled).toBe(false)
    expect(decideCompanionPoll({ kind: 'http', status: 403 }, 'u', 0).enabled).toBe(false)
    expect(decideCompanionPoll({ kind: 'http', status: 401 }, 'u', 0).enabled).toBe(false)
  })
})

describe('discarding unsaved audio (CMP-001)', () => {
  it('TC-CMP-DISC-01: releases the session and cancels the server meeting even if the cancel fails', async () => {
    const calls: string[] = []
    const session = {
      activeMeetingId: 'm1',
      dispose: () => calls.push('dispose'),
      reset: () => calls.push('reset'),
    }
    const cancel = vi.fn(async () => { calls.push('cancel'); throw new Error('offline') })
    expect(await discardUnsavedRecording(session, cancel)).toBe('m1')
    expect(cancel).toHaveBeenCalledWith('m1')
    expect(calls).toEqual(['dispose', 'cancel', 'reset'])
    expect(await discardUnsavedRecording(null, cancel)).toBeNull()
  })

  it('TC-CMP-DISC-02: the companion page handles the discard action and the provider exposes it', async () => {
    const { readFileSync } = await import('node:fs')
    const page = readFileSync('src/components/meetings/DesktopCompanion.tsx', 'utf8')
    const provider = readFileSync('src/components/meetings/RecordingProvider.tsx', 'utf8')
    expect(page).toContain("if (action === 'discard') return void discardRecording()")
    expect(page).toContain('bridge?.state({ enabled: active, recording: isRecording, busy: working, nextEvent, observingRecording:')
    expect(provider).toContain('discardUnsavedRecording(session')
  })
})
