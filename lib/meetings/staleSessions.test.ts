import { describe, expect, it } from 'vitest'

import { DEFAULT_STALE_AFTER_MS, settleStaleSession, type MeetingSessionState } from './staleSessions'

const NOW = new Date('2026-08-16T12:00:00Z')
const LONG_AGO = '2026-03-11T03:16:31.962Z'
const MINUTES_AGO = new Date(NOW.getTime() - 10 * 60 * 1000).toISOString()

function session(overrides: Partial<MeetingSessionState> = {}): MeetingSessionState {
  return {
    id: 'session-1',
    status: 'recording',
    transcript_status: 'pending',
    summary_status: 'pending',
    recommendations_status: 'pending',
    updated_at: LONG_AGO,
    created_at: LONG_AGO,
    segment_count: 0,
    ...overrides,
  }
}

describe('rows that must be left alone', () => {
  it('TC-STS-01: a session that already settled is not touched', () => {
    for (const status of ['completed', 'failed', 'canceled']) {
      expect(settleStaleSession(session({ status }), NOW)).toBeNull()
    }
  })

  it('TC-STS-02: a recording started ten minutes ago is still running', () => {
    // The whole risk of this sweep is destroying live work. A recording holds
    // `recording` for as long as it records.
    expect(settleStaleSession(session({ updated_at: MINUTES_AGO, created_at: MINUTES_AGO }), NOW)).toBeNull()
  })

  it('TC-STS-03: a long recording inside the window is still running', () => {
    const withinWindow = new Date(NOW.getTime() - (DEFAULT_STALE_AFTER_MS - 60_000)).toISOString()
    expect(settleStaleSession(session({ updated_at: withinWindow }), NOW)).toBeNull()
  })

  it('TC-STS-04: a row with no usable timestamp is left for a person to look at', () => {
    expect(settleStaleSession(session({ updated_at: null, created_at: null }), NOW)).toBeNull()
    expect(settleStaleSession(session({ updated_at: 'not a date', created_at: null }), NOW)).toBeNull()
  })
})

describe('a transcript that settled while the session did not', () => {
  it('TC-STS-05: processing + transcript ready becomes completed', () => {
    // The stop route writes both; this shape only exists because it died
    // between the two writes.
    const settlement = settleStaleSession(
      session({ status: 'processing', transcript_status: 'ready', segment_count: 30 }),
      NOW,
    )
    expect(settlement).toMatchObject({
      status: 'completed',
      transcript_status: 'ready',
      reason: 'transcript_settled_but_status_did_not',
    })
  })

  it('TC-STS-06: processing + transcript failed becomes failed', () => {
    expect(settleStaleSession(session({ status: 'processing', transcript_status: 'failed' }), NOW))
      .toMatchObject({ status: 'failed', transcript_status: 'failed' })
  })

  it('TC-STS-07: an empty transcript completes rather than failing', () => {
    // "Nothing was said" is not a failure — the rule 20260814150000 added.
    expect(settleStaleSession(session({ status: 'processing', transcript_status: 'empty' }), NOW))
      .toMatchObject({ status: 'completed', transcript_status: 'empty' })
  })

  it('TC-STS-08: an empty transcript settles its dependents empty, not failed', () => {
    // A retry cannot help where there was no speech, so the UI must not be told
    // to offer one.
    expect(settleStaleSession(session({ status: 'processing', transcript_status: 'empty' }), NOW))
      .toMatchObject({ summary_status: 'empty', recommendations_status: 'empty' })
  })
})

describe('a transcript that never settled', () => {
  it('TC-STS-09: captured segments complete, so the user can read them', () => {
    const settlement = settleStaleSession(session({ status: 'recording', segment_count: 14 }), NOW)
    expect(settlement).toMatchObject({
      status: 'completed',
      transcript_status: 'ready',
      reason: 'transcript_captured_but_never_finalised',
    })
  })

  it('TC-STS-10: nothing captured fails rather than reporting empty', () => {
    // `empty` means the pipeline ran and found no speech. An abandoned
    // recording never ran, and claiming otherwise would tell the user their
    // microphone was silent when in fact nothing ever transcribed it.
    expect(settleStaleSession(session({ status: 'recording', segment_count: 0 }), NOW)).toMatchObject({
      status: 'failed',
      transcript_status: 'failed',
      reason: 'abandoned_with_nothing_captured',
    })
  })

  it('TC-STS-11: a scheduled session that never started fails', () => {
    expect(settleStaleSession(session({ status: 'scheduled' }), NOW)?.status).toBe('failed')
  })
})

describe('dependent stages', () => {
  it('TC-STS-12: never leaves a dependent pending, which is what spins the UI', () => {
    const settlement = settleStaleSession(session({ status: 'recording', segment_count: 3 }), NOW)
    expect(settlement?.summary_status).not.toBe('pending')
    expect(settlement?.recommendations_status).not.toBe('pending')
  })

  it('TC-STS-13: a dependent that already succeeded keeps its result', () => {
    const settlement = settleStaleSession(
      session({ status: 'processing', transcript_status: 'ready', summary_status: 'ready', segment_count: 30 }),
      NOW,
    )
    expect(settlement?.summary_status).toBe('ready')
    expect(settlement?.recommendations_status).toBe('failed')
  })
})

describe('every session found stuck in production', () => {
  // The five months of accumulated rows the sweep exists to clear.
  const observed: Array<[Partial<MeetingSessionState>, string, string]> = [
    [{ status: 'recording', transcript_status: 'pending', segment_count: 0 }, 'failed', 'failed'],
    [{ status: 'recording', transcript_status: 'failed', segment_count: 0 }, 'failed', 'failed'],
    [{ status: 'recording', transcript_status: 'processing', segment_count: 30 }, 'completed', 'ready'],
    [{ status: 'processing', transcript_status: 'failed', segment_count: 0 }, 'failed', 'failed'],
    [{ status: 'processing', transcript_status: 'processing', segment_count: 30 }, 'completed', 'ready'],
    [{ status: 'processing', transcript_status: 'processing', segment_count: 0 }, 'failed', 'failed'],
  ]

  it.each(observed)('TC-STS-14: %o settles', (overrides, status, transcript) => {
    expect(settleStaleSession(session(overrides), NOW)).toMatchObject({
      status,
      transcript_status: transcript,
    })
  })
})
