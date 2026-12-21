import { describe, expect, it } from 'vitest'
import { activeSlot, localClock, normalizeSlots, planStudyNudge, slotsAreSpaced, DEFAULT_NUDGE_PREFERENCES } from './nudgePlanner'

const card = { key: 'n:note-1:abc', noteId: 'note-1', noteTitle: 'EE 120 · Lecture 5', kind: 'definition' as const, front: 'Karnaugh map' }
const base = { userId: 'user-1', timezone: 'America/Los_Angeles', preferences: DEFAULT_NUDGE_PREFERENCES, dueCount: 3, newCount: 7, card }

describe('planStudyNudge (STD-004)', () => {
  it('TC-STD-004-01 fires inside a local slot hour with a question from the most overdue card', () => {
    // 18:05 UTC = 10:05 in Los Angeles (PST).
    const plan = planStudyNudge({ ...base, now: new Date('2026-11-20T18:05:00Z') })
    expect(plan).toMatchObject({
      slot: '10:00',
      localDate: '2026-11-20',
      title: 'Recall check · 3 cards due',
      body: 'Define: Karnaugh map (+2 more) · from EE 120 · Lecture 5',
      payload: { kind: 'study_nudge', url: '/notes?study=due', deep_link: 'scholarcal://notes/study', note_id: 'note-1', card_key: card.key, due_count: '3', new_count: '7' },
      expiresAt: '2026-11-21T00:05:00.000Z',
    })
    expect(plan!.idempotencyKey('push')).toBe('study-nudge:user-1:2026-11-20:10:00:push')
    expect(plan!.idempotencyKey('in_app')).toBe('study-nudge:user-1:2026-11-20:10:00:in_app')
  })

  it('TC-STD-004-02 stays quiet outside slots, when disabled, or with nothing to study', () => {
    const now = new Date('2026-11-20T18:05:00Z')
    expect(planStudyNudge({ ...base, now: new Date('2026-11-20T20:05:00Z') })).toBeNull()
    expect(planStudyNudge({ ...base, now, preferences: { enabled: false, slots: ['10:00'] } })).toBeNull()
    expect(planStudyNudge({ ...base, now, dueCount: 0, newCount: 0 })).toBeNull()
    expect(planStudyNudge({ ...base, now, card: null })).toBeNull()
  })

  it('TC-STD-004-03 counts new cards when none are due, and falls back to UTC for a bad zone', () => {
    const plan = planStudyNudge({ ...base, dueCount: 0, newCount: 1, timezone: 'Not/AZone', now: new Date('2026-11-20T19:30:00Z') })
    expect(plan).toMatchObject({ slot: '19:00', title: 'Recall check · 1 new card', body: 'Define: Karnaugh map · from EE 120 · Lecture 5' })
  })

  it('TC-STD-004-04 normalizes slots, keeping them an hour apart around midnight too', () => {
    expect(normalizeSlots(['19:00', 'bad', '07:30', '19:00'])).toEqual(['07:30', '19:00'])
    expect(normalizeSlots([])).toEqual(['10:00', '19:00'])
    expect(normalizeSlots(['01:00', '03:00', '05:00', '07:00', '09:00'])).toHaveLength(4)
    expect(normalizeSlots(['10:10', '10:20', '11:10'])).toEqual(['10:10', '11:10'])
    expect(normalizeSlots(['23:30', '00:10'])).toEqual(['00:10'])
    expect(slotsAreSpaced(['10:10', '10:20'])).toBe(false)
    expect(slotsAreSpaced(['23:30', '00:15'])).toBe(false)
    expect(slotsAreSpaced(['10:00', '11:00', '23:00'])).toBe(true)
    expect(localClock(new Date('2026-11-21T02:30:00Z'), 'America/New_York')).toEqual({ date: '2026-11-20', minutes: 21 * 60 + 30 })
  })

  it('TC-STD-004-09 slot windows are an hour long and may cross midnight onto the slot\'s own date', () => {
    expect(activeSlot(['07:30'], { date: '2026-11-20', minutes: 7 * 60 + 29 })).toBeNull()
    expect(activeSlot(['07:30'], { date: '2026-11-20', minutes: 8 * 60 + 29 })).toEqual({ slot: '07:30', date: '2026-11-20' })
    expect(activeSlot(['07:30'], { date: '2026-11-20', minutes: 8 * 60 + 30 })).toBeNull()
    expect(activeSlot(['23:30'], { date: '2026-11-20', minutes: 23 * 60 + 5 })).toBeNull()
    expect(activeSlot(['23:30'], { date: '2026-11-21', minutes: 5 })).toEqual({ slot: '23:30', date: '2026-11-20' })
    expect(activeSlot(['23:30'], { date: '2026-12-01', minutes: 5 })).toEqual({ slot: '23:30', date: '2026-11-30' })
  })

  it('TC-STD-004-10 every slot gets exactly one hourly (:05) sweep, including 23:30 across midnight', () => {
    const prefs = { enabled: true, slots: ['00:40', '10:10', '23:30'] }
    const fired: string[] = []
    for (let hour = 0; hour < 48; hour += 1) {
      const now = new Date(Date.UTC(2026, 10, 20, hour, 5))
      const plan = planStudyNudge({ ...base, timezone: 'UTC', preferences: prefs, now })
      if (plan) fired.push(plan.idempotencyKey('push'))
    }
    expect(fired).toEqual([
      // 00:05 on the 20th still belongs to the 19th's 23:30 slot.
      'study-nudge:user-1:2026-11-19:23:30:push',
      'study-nudge:user-1:2026-11-20:00:40:push',
      'study-nudge:user-1:2026-11-20:10:10:push',
      'study-nudge:user-1:2026-11-20:23:30:push',
      'study-nudge:user-1:2026-11-21:00:40:push',
      'study-nudge:user-1:2026-11-21:10:10:push',
    ])
  })
})
