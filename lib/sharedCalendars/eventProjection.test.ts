import { describe, expect, it } from 'vitest'
import {
  eventBelongsToCalendarProjection,
  resolveIncludePersonalEvents,
} from './eventProjection'

describe('backend calendar event projection', () => {
  it('fails closed when a shared subset omits the personal flag', () => {
    expect(resolveIncludePersonalEvents(null, true)).toBe(false)
    expect(resolveIncludePersonalEvents(null, false)).toBe(true)
    expect(resolveIncludePersonalEvents('1', true)).toBe(true)
    expect(resolveIncludePersonalEvents('0', false)).toBe(false)
  })

  it('keeps only selected shared events when Personal is hidden', () => {
    const options = {
      includePersonal: false,
      includePublicHolidays: false,
      visibleSharedCalendarIds: new Set(['shared-1']),
    }

    expect(eventBelongsToCalendarProjection({ shared_calendar_id: 'shared-1' }, options)).toBe(true)
    expect(eventBelongsToCalendarProjection({ shared_calendar_id: 'shared-2' }, options)).toBe(false)
    expect(eventBelongsToCalendarProjection({ shared_calendar_id: null }, options)).toBe(false)
  })

  it('allows public holidays without allowing other personal providers', () => {
    const options = {
      includePersonal: false,
      includePublicHolidays: true,
      visibleSharedCalendarIds: new Set<string>(),
    }

    expect(eventBelongsToCalendarProjection({
      source_metadata: { kind: 'public_holiday' },
    }, options)).toBe(true)
    expect(eventBelongsToCalendarProjection({
      source_metadata: { kind: 'google_calendar_event' },
    }, options)).toBe(false)
  })
})
