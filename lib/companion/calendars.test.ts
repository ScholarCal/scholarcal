import { describe, expect, it } from 'vitest'
import { calendarSelected, companionCalendarKey, normalizeHidden } from './calendars'
import { toggleCalendar } from '../../src/components/companion/CompanionCalendars'

const shared = 'shared:11111111-1111-1111-1111-111111111111'
const google = 'external:google:ethan@gmail.com'

describe('companion calendar selection (CMP-014)', () => {
  it('TC-CMP-CAL-01: keys events by connected (provider + provider calendar id), shared or ScholarCal calendar; null hides nothing', () => {
    expect(companionCalendarKey({ provider: 'google', external_calendar_id: 'ethan@gmail.com' })).toBe(google)
    expect(companionCalendarKey({ shared_calendar_id: shared.slice(7) })).toBe(shared)
    expect(companionCalendarKey({ provider: 'local', external_calendar_id: null })).toBe('scholarcal')
    expect(calendarSelected(google, null)).toBe(true)
    expect(calendarSelected(google, [google])).toBe(false)
    // A calendar connected after the user saved still shows (only unticked ones are stored).
    expect(calendarSelected('external:microsoft:new', [google])).toBe(true)
    expect(normalizeHidden(null)).toBeNull()
    expect(normalizeHidden([])).toBeNull()
    expect(normalizeHidden(['scholarcal', 'scholarcal', shared.toUpperCase(), google])).toEqual(['scholarcal', shared, google])
    expect(normalizeHidden(['scholarcal', 'drop table'])).toBeUndefined()
    expect(normalizeHidden('scholarcal')).toBeUndefined()
  })

  it('toggling stores only unticked calendars and saves null once every calendar is on again', () => {
    const off = toggleCalendar(null, google, false)
    expect(off).toEqual([google])
    expect(toggleCalendar(off, google, true)).toBeNull()
  })
})
