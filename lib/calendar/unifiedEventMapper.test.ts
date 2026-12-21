import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { stripProviderPrefix, toClientEvent, toClientEvents, type UnifiedApiEvent } from './unifiedEventMapper'

const ROW: UnifiedApiEvent = {
  id: 'evt-1',
  provider: 'local',
  title: 'Introduction to Web Programming',
  description: 'Lecture',
  location: 'Boca Raton, General Classroom South Boca, 119',
  start_time: '2026-08-24T15:00:00.000Z',
  end_time: '2026-08-24T17:50:00.000Z',
  all_day: false,
  color: '#3B82F6',
  shared_calendar_id: null,
  conference_link: 'https://meet.google.com/abc-defg-hij',
  conference_type: 'meet',
}

describe('the field that went missing', () => {
  it('TC-UEM-01: carries location through', () => {
    // MonthView's copy of this mapping omitted `location`. An event opened from
    // the month grid reached the edit modal with the field blank, and saving the
    // form wrote that blankness back over a real address.
    expect(toClientEvent(ROW).location).toBe('Boca Raton, General Classroom South Boca, 119')
  })

  it('TC-UEM-02: carries every field a caller might edit', () => {
    const mapped = toClientEvent(ROW)
    expect(mapped).toMatchObject({
      id: 'evt-1',
      title: 'Introduction to Web Programming',
      description: 'Lecture',
      location: 'Boca Raton, General Classroom South Boca, 119',
      start_time: '2026-08-24T15:00:00.000Z',
      end_time: '2026-08-24T17:50:00.000Z',
      color: '#3B82F6',
      conference_link: 'https://meet.google.com/abc-defg-hij',
      conference_type: 'meet',
    })
  })
})

describe('absent vs empty', () => {
  it('TC-UEM-03: a null location is absent, not an empty string', () => {
    // An empty string would look like a location the user had cleared.
    const mapped = toClientEvent({ ...ROW, location: null })
    expect(mapped.location).toBeUndefined()
  })

  it('TC-UEM-04: keeps an explicit null shared_calendar_id, which means personal', () => {
    // Distinct from "the field was not returned" — the edit modal reads this to
    // decide which calendar is selected.
    expect(toClientEvent(ROW).shared_calendar_id).toBeNull()
    expect(toClientEvent({ ...ROW, shared_calendar_id: undefined }).shared_calendar_id).toBeUndefined()
  })

  it('TC-UEM-05: defaults all_day to false rather than leaving it undefined', () => {
    expect(toClientEvent({ ...ROW, all_day: undefined }).all_day).toBe(false)
    expect(toClientEvent({ ...ROW, all_day: true }).all_day).toBe(true)
  })
})

describe('titles', () => {
  it('TC-UEM-06: strips the provider tag', () => {
    expect(stripProviderPrefix('[canvas] Quiz 3')).toBe('Quiz 3')
    expect(toClientEvent({ ...ROW, title: '[google] Standup' }).title).toBe('Standup')
  })

  it('TC-UEM-07: leaves an ordinary bracketed title alone', () => {
    expect(stripProviderPrefix('[URGENT] Advising')).toBe('[URGENT] Advising')
  })
})

describe('options', () => {
  it('TC-UEM-08: stamps the signed-in user', () => {
    expect(toClientEvent(ROW, { userId: 'user-ethan' }).user_id).toBe('user-ethan')
    expect(toClientEvent(ROW).user_id).toBe('')
  })

  it('TC-UEM-09: a shared-calendar colour overrides the event colour', () => {
    expect(toClientEvent(ROW, { colorOverride: '#EC4899' }).color).toBe('#EC4899')
  })

  it('TC-UEM-10: resolves options per row when given a function', () => {
    const mapped = toClientEvents(
      [ROW, { ...ROW, id: 'evt-2', shared_calendar_id: 'cal-1' }],
      (event) => (event.shared_calendar_id ? { colorOverride: '#EC4899' } : {}),
    )
    expect(mapped[0].color).toBe('#3B82F6')
    expect(mapped[1].color).toBe('#EC4899')
  })

  it('TC-UEM-11: an absent feed maps to an empty list', () => {
    expect(toClientEvents(undefined)).toEqual([])
  })
})

describe('every view uses it', () => {
  // The bug was not that one mapping was wrong; it was that there were five of
  // them and no way to notice when they drifted apart.
  const views = [
    'src/components/MonthView.tsx',
    'src/components/WeekView.tsx',
    'src/components/DayView.tsx',
    'src/components/EventsPanel.tsx',
    'app/(app)/dashboard/page.tsx',
  ]

  it.each(views)('TC-UEM-12: %s maps through the shared mapper', (view) => {
    const source = readFileSync(resolve(process.cwd(), view), 'utf8')
    expect(source).toContain('unifiedEventMapper')
    // A local re-declaration is how the copies came to exist in the first place.
    expect(source).not.toMatch(/^type UnifiedEvent = \{/m)
  })
})
