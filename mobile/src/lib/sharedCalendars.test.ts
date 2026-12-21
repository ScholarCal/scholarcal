import { describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({ postJson: vi.fn() }))
vi.mock('./api', () => ({ apiJson: vi.fn(), patchJson: vi.fn(), postJson: apiMocks.postJson }))

import {
  PERSONAL_CALENDAR_ID,
  createSharedCalendar,
  filterVisibleEvents,
  isEventVisible,
  publishHiddenCalendarIds,
  readHiddenCalendarIds,
  subscribeToHiddenCalendarIds,
  toggleCalendarHidden,
  writeHiddenCalendarIds,
} from './sharedCalendars'

/** Minimal in-memory Storage stand-in. */
function fakeStorage(initial?: string) {
  let value = initial
  return {
    getItem: () => value ?? null,
    setItem: (_k: string, v: string) => { value = v },
    read: () => value,
  }
}

describe('visibility persistence', () => {
  it('TC-MSC-01: stores hidden ids, so a newly shared calendar shows by default', () => {
    // Storing the visible set instead would hide any calendar this device has
    // not seen, which reads to the user as "the share did not work".
    const store = fakeStorage()
    writeHiddenCalendarIds(new Set(['cal-a']), store)
    const hidden = readHiddenCalendarIds(store)
    expect(hidden.has('cal-a')).toBe(true)
    expect(hidden.has('brand-new-calendar')).toBe(false)
  })

  it('TC-MSC-02: corrupt or empty storage does not blank the calendar', () => {
    for (const raw of ['', 'not json', '{"not":"an array"}', '[1,2,3]']) {
      expect(readHiddenCalendarIds(fakeStorage(raw)).size).toBe(0)
    }
  })

  it('TC-MSC-03: a storage failure does not break a toggle', () => {
    const throwing = { setItem: () => { throw new Error('QuotaExceeded') } }
    expect(() => writeHiddenCalendarIds(new Set(['x']), throwing)).not.toThrow()
  })
})

describe('toggling', () => {
  it('TC-MSC-04: toggle is its own inverse and does not mutate the input', () => {
    const start = new Set(['cal-a'])
    const off = toggleCalendarHidden(start, 'cal-b')
    expect(off.has('cal-b')).toBe(true)
    expect(start.has('cal-b')).toBe(false)
    expect(toggleCalendarHidden(off, 'cal-b').has('cal-b')).toBe(false)
  })
})

describe('event filtering', () => {
  const personal = { shared_calendar_id: null }
  const shared = { shared_calendar_id: 'cal-shared' }

  it('TC-MSC-05: hiding a shared calendar hides only its events', () => {
    const hidden = new Set(['cal-shared'])
    expect(isEventVisible(shared, hidden)).toBe(false)
    expect(isEventVisible(personal, hidden)).toBe(true)
  })

  it('TC-MSC-06: an event with no shared calendar is governed by the personal sentinel', () => {
    expect(isEventVisible(personal, new Set([PERSONAL_CALENDAR_ID]))).toBe(false)
    expect(isEventVisible(personal, new Set())).toBe(true)
    // A missing field behaves the same as an explicit null.
    expect(isEventVisible({}, new Set([PERSONAL_CALENDAR_ID]))).toBe(false)
  })

  it('TC-MSC-07: nothing hidden means everything renders', () => {
    const events = [personal, shared, { shared_calendar_id: 'cal-other' }]
    expect(filterVisibleEvents(events, new Set())).toHaveLength(3)
  })

  it('TC-MSC-08: filtering preserves order and drops only hidden calendars', () => {
    const events = [
      { id: 'a', shared_calendar_id: null },
      { id: 'b', shared_calendar_id: 'cal-shared' },
      { id: 'c', shared_calendar_id: 'cal-other' },
    ]
    const kept = filterVisibleEvents(events, new Set(['cal-shared']))
    expect(kept.map((e) => e.id)).toEqual(['a', 'c'])
  })
})

/**
 * Visibility has two editors now — the picker above the tab bar and the
 * Settings list. If a write does not announce itself, the calendar underneath
 * the picker keeps drawing a calendar the user just hid.
 */
describe('visibility change notification', () => {
  it('TC-MSC-09: publishing persists and notifies subscribers', () => {
    const storage = fakeStorage()
    const events = new EventTarget()
    let notified = 0
    subscribeToHiddenCalendarIds(() => { notified += 1 }, events)

    publishHiddenCalendarIds(new Set(['cal-shared']), { storage, events })

    expect(notified).toBe(1)
    expect(readHiddenCalendarIds(storage)).toEqual(new Set(['cal-shared']))
  })

  it('TC-MSC-10: unsubscribing stops delivery', () => {
    const storage = fakeStorage()
    const events = new EventTarget()
    let notified = 0
    const unsubscribe = subscribeToHiddenCalendarIds(() => { notified += 1 }, events)
    unsubscribe()

    publishHiddenCalendarIds(new Set(['cal-shared']), { storage, events })

    expect(notified).toBe(0)
    // The write still happened; only the announcement was dropped.
    expect(readHiddenCalendarIds(storage)).toEqual(new Set(['cal-shared']))
  })
})

describe('createSharedCalendar', () => {
  it('TC-MSC-SHARE-1: the creator comes back as owner, so the sharing sheet offers invites', async () => {
    apiMocks.postJson.mockResolvedValue({ calendar: { id: 'c1', name: 'Work', color: '#123456' } })
    const calendar = await createSharedCalendar({ name: ' Work ' })
    expect(calendar.role).toBe('owner')
    expect(apiMocks.postJson).toHaveBeenCalledWith('/api/calendars', expect.objectContaining({ name: 'Work' }))
  })
})
