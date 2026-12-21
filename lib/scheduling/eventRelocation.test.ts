import { describe, expect, it } from 'vitest'

import {
  destinationColumnValue,
  matchesSelection,
  normalizeCalendarId,
  planRelocation,
  type RelocatableEvent,
  type RelocationDestination,
} from './eventRelocation'

const ETHAN = 'user-ethan'
const HANNA = 'user-hanna'
const SHARED: RelocationDestination = { id: 'cal-shared', name: 'Hanna & Ethan', role: 'owner' }
const PERSONAL: RelocationDestination = { id: 'personal', name: 'Personal', role: 'personal' }

function evt(overrides: Partial<RelocatableEvent> = {}): RelocatableEvent {
  return {
    id: 'evt-1',
    user_id: ETHAN,
    title: 'Introduction to Web Programming',
    start_time: '2026-08-24T15:00:00.000Z',
    shared_calendar_id: null,
    source: 'schedule_upload_ai',
    status: 'confirmed',
    ...overrides,
  }
}

describe('personal is null, not a string', () => {
  it('TC-REL-01: treats null and "personal" as the same calendar', () => {
    expect(normalizeCalendarId(null)).toBe('personal')
    expect(normalizeCalendarId(undefined)).toBe('personal')
    expect(normalizeCalendarId('personal')).toBe('personal')
    expect(normalizeCalendarId('cal-shared')).toBe('cal-shared')
  })

  it('TC-REL-02: writes NULL for personal, never the literal string', () => {
    // The column is a foreign key; the string would point at a calendar that
    // does not exist.
    expect(destinationColumnValue(PERSONAL)).toBeNull()
    expect(destinationColumnValue(SHARED)).toBe('cal-shared')
  })
})

describe('refusals', () => {
  it('TC-REL-03: refuses a calendar you can only view', () => {
    const result = planRelocation({
      userId: ETHAN,
      destination: { id: 'cal-ro', name: 'Class Roster', role: 'viewer' },
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt()],
    })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'DESTINATION_READ_ONLY' } })
  })

  it('TC-REL-04: refuses an unfiltered move', () => {
    // Without this, "move my events to the shared calendar" would sweep the
    // owner's whole private calendar onto a calendar other people read.
    const result = planRelocation({
      userId: ETHAN, destination: SHARED, selection: {}, candidates: [evt()],
    })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'NO_SELECTION' } })
  })

  it('TC-REL-05: says so when nothing matched', () => {
    const result = planRelocation({
      userId: ETHAN, destination: SHARED, selection: { source: 'canvas' }, candidates: [evt()],
    })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'NO_MATCHING_EVENTS' } })
  })

  it('TC-REL-06: says so when everything is already there', () => {
    const result = planRelocation({
      userId: ETHAN,
      destination: SHARED,
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt({ shared_calendar_id: 'cal-shared' })],
    })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'NOTHING_TO_MOVE' } })
  })
})

describe('ownership', () => {
  it('TC-REL-07: never moves somebody else’s event', () => {
    // Hanna's events on the shared calendar are hers. Relocating them would take
    // them out from under her.
    const result = planRelocation({
      userId: ETHAN,
      destination: PERSONAL,
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt({ shared_calendar_id: 'cal-shared' }), evt({ id: 'evt-2', user_id: HANNA, shared_calendar_id: 'cal-shared' })],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.moving.map((e) => e.id)).toEqual(['evt-1'])
    expect(result.plan.notOwned.map((e) => e.id)).toEqual(['evt-2'])
    expect(result.plan.summary).toContain('belong to someone else')
  })

  it('TC-REL-08: refuses when every match belongs to someone else', () => {
    const result = planRelocation({
      userId: ETHAN,
      destination: PERSONAL,
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt({ user_id: HANNA, shared_calendar_id: 'cal-shared' })],
    })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'NOTHING_TO_MOVE' } })
  })
})

describe('disclosure', () => {
  it('TC-REL-09: flags that a private event becomes visible to others', () => {
    // The thing a user is really deciding when they confirm.
    const result = planRelocation({
      userId: ETHAN,
      destination: SHARED,
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt()],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.publishesToOthers).toBe(true)
    expect(result.plan.summary).toContain('Hanna & Ethan')
    expect(result.plan.summary).toMatch(/will be able to see them/i)
  })

  it('TC-REL-10: moving to personal discloses nothing', () => {
    const result = planRelocation({
      userId: ETHAN,
      destination: PERSONAL,
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt({ shared_calendar_id: 'cal-shared' })],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.publishesToOthers).toBe(false)
    expect(result.plan.summary).not.toMatch(/will be able to see/i)
  })

  it('TC-REL-11: a shared-to-shared move is not a new disclosure', () => {
    const result = planRelocation({
      userId: ETHAN,
      destination: SHARED,
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt({ shared_calendar_id: 'cal-other' })],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.publishesToOthers).toBe(false)
  })
})

describe('selection', () => {
  it('TC-REL-12: by import source — "my uploaded fall classes"', () => {
    expect(matchesSelection(evt(), { source: 'schedule_upload_ai' })).toBe(true)
    expect(matchesSelection(evt({ source: 'ai' }), { source: 'schedule_upload_ai' })).toBe(false)
  })

  it('TC-REL-13: by current calendar, with personal expressed either way', () => {
    expect(matchesSelection(evt({ shared_calendar_id: null }), { fromCalendarId: 'personal' })).toBe(true)
    expect(matchesSelection(evt({ shared_calendar_id: 'cal-shared' }), { fromCalendarId: 'personal' })).toBe(false)
  })

  it('TC-REL-14: by title, case-insensitively', () => {
    expect(matchesSelection(evt(), { titleContains: 'web programming' })).toBe(true)
    expect(matchesSelection(evt(), { titleContains: 'calculus' })).toBe(false)
  })

  it('TC-REL-15: by date range, half-open at the end', () => {
    const selection = { startsOnOrAfter: '2026-08-24T00:00:00.000Z', startsBefore: '2026-08-25T00:00:00.000Z' }
    expect(matchesSelection(evt(), selection)).toBe(true)
    expect(matchesSelection(evt({ start_time: '2026-08-25T00:00:00.000Z' }), selection)).toBe(false)
    expect(matchesSelection(evt({ start_time: '2026-08-23T23:59:00.000Z' }), selection)).toBe(false)
  })

  it('TC-REL-16: explicit ids override every other filter', () => {
    expect(matchesSelection(evt({ source: 'canvas' }), { eventIds: ['evt-1'], source: 'schedule_upload_ai' })).toBe(true)
    expect(matchesSelection(evt({ id: 'evt-9' }), { eventIds: ['evt-1'] })).toBe(false)
  })

  it('TC-REL-17: filters combine', () => {
    const selection = { source: 'schedule_upload_ai', fromCalendarId: 'personal', titleContains: 'web' }
    expect(matchesSelection(evt(), selection)).toBe(true)
    expect(matchesSelection(evt({ title: 'Methods of Calculus' }), selection)).toBe(false)
  })

  it('TC-REL-18: a cancelled event is never relocated', () => {
    const result = planRelocation({
      userId: ETHAN,
      destination: SHARED,
      selection: { source: 'schedule_upload_ai' },
      candidates: [evt({ status: 'cancelled' })],
    })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'NO_MATCHING_EVENTS' } })
  })
})

describe('the reported case', () => {
  it('TC-REL-19: moves an imported fall schedule off personal onto the shared calendar', () => {
    const classes = Array.from({ length: 128 }, (_, i) => evt({ id: `evt-${i}`, start_time: `2026-08-${24 + (i % 5)}T15:00:00.000Z` }))
    const hers = evt({ id: 'hers', user_id: HANNA, shared_calendar_id: 'cal-shared' })

    const result = planRelocation({
      userId: ETHAN,
      destination: SHARED,
      selection: { source: 'schedule_upload_ai', fromCalendarId: 'personal' },
      candidates: [...classes, hers],
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.moving).toHaveLength(128)
    expect(result.plan.notOwned).toHaveLength(0)
    expect(result.plan.summary).toContain('Move 128 events')
  })
})
