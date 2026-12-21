import { describe, expect, it } from 'vitest'
import { recordingInputFor, appendTurns, askResultTurn, clarifyQuestion, MAX_TURNS, normalizeQuestion, replySegments, safeAppLink, startsInLabel } from './chatState'

const origin = 'https://scholarcal.com'
const meetings = [
  { ref: 'M1', meeting_id: 'a', title: 'Advising with Golden', started_at: '2026-11-16T15:00:00Z', app_link: '/meetings/a' },
  { ref: 'M2', meeting_id: 'b', title: 'Lab sync', started_at: '2026-10-20T15:00:00Z', app_link: 'https://evil.example/x' },
]

describe('companion chat state (CMP-008)', () => {
  it('TC-CMP-CHAT-01: turns [M#] citations into meeting chips that link only inside ScholarCal', () => {
    expect(replySegments('On Nov 16 [M1] apply early. Also [M2, M1]. Ignore [M9].', meetings, origin)).toEqual([
      { type: 'text', text: 'On Nov 16 ' },
      { type: 'cite', ref: 'M1', title: 'Advising with Golden', href: 'https://scholarcal.com/meetings/a' },
      { type: 'text', text: ' apply early. Also ' },
      { type: 'cite', ref: 'M2', title: 'Lab sync', href: null },
      { type: 'cite', ref: 'M1', title: 'Advising with Golden', href: 'https://scholarcal.com/meetings/a' },
      { type: 'text', text: '. Ignore [M9].' },
    ])
    expect(safeAppLink('//evil.example', origin)).toBeNull()
    expect(safeAppLink('javascript:alert(1)', origin)).toBeNull()
  })

  it('TC-CMP-CHAT-02: maps an answer with clarify options and the index-pending note', () => {
    const turn = askResultTurn(200, { success: true, reply: 'Which one? [M1] [M2]', meetings, index_pending: true,
      clarify: { question: 'Which meeting?', options: [{ ref: 'M1', meeting_id: 'a', label: 'Nov 16 · Advising' }, { ref: 'M2', meeting_id: 'b', label: ' ' }] } }, origin)
    expect(turn).toMatchObject({ kind: 'answer', indexPending: true, clarify: { question: 'Which meeting?', options: [{ ref: 'M1' }] } })
    expect(clarifyQuestion(' What did Golden say? ', { ref: 'M1', meeting_id: 'a', label: 'Nov 16 · Advising' }))
      .toBe('What did Golden say? (in "Nov 16 · Advising")')
  })

  it('TC-CMP-CHAT-03: shows the upgrade offer on 403 and the weekly limit on 429, linking only to /pricing', () => {
    expect(askResultTurn(403, { code: 'UPGRADE_REQUIRED', required_plan_name: 'Pro', upgrade_url: 'https://scholarcal.com/pricing?checkout=max_monthly&source=api' }, origin))
      .toEqual({ role: 'assistant', kind: 'upgrade', text: 'Asking about your meetings is included with ScholarCal Pro.',
        actionHref: 'https://scholarcal.com/pricing?checkout=max_monthly&source=api', actionLabel: 'Upgrade to Pro' })
    const quota = askResultTurn(429, { code: 'USAGE_LIMIT_REACHED', reset_at: '2026-11-23T00:00:00Z', upgrade_url: '/pricing?checkout=pro_monthly', recommended_plan: 'pro' }, origin)
    expect(quota).toMatchObject({ kind: 'quota', actionHref: 'https://scholarcal.com/pricing?checkout=pro_monthly', actionLabel: 'See plans' })
    expect(quota.kind === 'quota' && quota.text).toMatch(/^You've used this week's AI questions\. It resets /)
    expect(askResultTurn(403, { code: 'UPGRADE_REQUIRED', upgrade_url: 'https://evil.example/pricing' }, origin)).toMatchObject({ actionHref: null })
  })

  it('TC-CMP-CHAT-04: reports errors plainly and keeps a short in-session history', () => {
    expect(askResultTurn(504, { error: 'Answering took too long. Please try again.', code: 'ASK_TIMEOUT' }, origin))
      .toMatchObject({ kind: 'error', text: 'Answering took too long. Please try again.' })
    expect(askResultTurn(0, null, origin)).toMatchObject({ kind: 'error', text: 'Could not answer right now. Please try again.' })
    expect(askResultTurn(401, {}, origin)).toMatchObject({ text: 'Your session expired. Sign in to ScholarCal again.' })
    let history = appendTurns([], { role: 'user', text: 'q0' })
    for (let i = 1; i < 20; i++) history = appendTurns(history, { role: 'user', text: 'q' + i })
    expect(history).toHaveLength(MAX_TURNS)
    expect(history[history.length - 1]).toEqual({ role: 'user', text: 'q19' })
    expect(normalizeQuestion('   ')).toBeNull()
    expect(normalizeQuestion('x'.repeat(1200))).toHaveLength(1000)
  })

  it('TC-CMP-CHAT-05: labels agenda countdowns', () => {
    const now = Date.UTC(2026, 10, 19, 15)
    expect(startsInLabel(now - 1000, now)).toBe('now')
    expect(startsInLabel(now + 4 * 60_000 + 1, now)).toBe('in 5 min')
    expect(startsInLabel(now + 80 * 60_000, now)).toBe('in 1 h 20 min')
    expect(startsInLabel(now + 120 * 60_000, now)).toBe('in 2 h')
  })

  it('TC-CMP-CHAT-06: an agenda recording passes only the event title, never its conference link', () => {
    const pending = { id: 'rec-1', title: 'Zoom standup', meetingUrl: 'https://zoom.us/j/123' }
    expect(recordingInputFor(pending, 'rec-1')).toEqual({ title: 'Zoom standup' })
    expect(recordingInputFor(pending, undefined)).toEqual({})
    expect(recordingInputFor(pending, 'rec-2')).toEqual({})
    expect(recordingInputFor(null, 'rec-1')).toEqual({})
  })
})
