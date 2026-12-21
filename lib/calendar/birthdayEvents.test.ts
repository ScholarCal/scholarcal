import { describe, expect, it } from 'vitest'
import { birthdayDateInYear, birthdayOccurrences, parseBirthday, type BirthdayPerson } from './birthdayEvents'

const owner: BirthdayPerson = { key: 'me', name: 'Ethan', birthday: '2004-03-09', self: true }
const friend: BirthdayPerson = { key: 'c1', name: 'Joseph', birthday: '1999-11-21' }

describe('parseBirthday', () => {
  it('TC-BDAY-01: reads a full date, and a day/month with no usable year', () => {
    expect(parseBirthday('2004-03-09')).toEqual({ year: 2004, month: 3, day: 9 })
    expect(parseBirthday('0001-03-09')).toEqual({ year: null, month: 3, day: 9 })
  })

  it('TC-BDAY-02: rejects anything that is not a real calendar day', () => {
    for (const value of ['', 'today', '2026-13-01', '2026-02-31', '09/03/2004', null, undefined]) {
      expect(parseBirthday(value as string)).toBeNull()
    }
    expect(parseBirthday('2004-02-29')).toEqual({ year: 2004, month: 2, day: 29 })
  })
})

describe('birthdayDateInYear', () => {
  it('TC-BDAY-03: a 29 February birthday is marked on 28 February in ordinary years', () => {
    const leapling = parseBirthday('2004-02-29')!
    expect(birthdayDateInYear(leapling, 2028).toISOString()).toBe('2028-02-29T00:00:00.000Z')
    expect(birthdayDateInYear(leapling, 2026).toISOString()).toBe('2026-02-28T00:00:00.000Z')
    expect(birthdayDateInYear(leapling, 2100).toISOString()).toBe('2100-02-28T00:00:00.000Z')
  })
})

describe('birthdayOccurrences', () => {
  it('TC-BDAY-04: marks the whole day and says the age being turned', () => {
    const [event] = birthdayOccurrences([owner], '2026-03-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z')
    expect(event.start_time).toBe('2026-03-09T00:00:00.000Z')
    expect(event.end_time).toBe('2026-03-10T00:00:00.000Z')
    expect(event.all_day).toBe(true)
    expect(event.title).toBe('Your birthday 🎂 (turning 22)')
  })

  it('TC-BDAY-05: names a friend, and leaves out an age nobody told us', () => {
    const [named] = birthdayOccurrences([friend], '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')
    expect(named.title).toBe("Joseph's birthday 🎂 (turning 27)")
    const [yearless] = birthdayOccurrences(
      [{ key: 'c2', name: 'Chris', birthday: '0001-06-02' }],
      '2026-06-01T00:00:00.000Z',
      '2026-07-01T00:00:00.000Z',
    )
    expect(yearless.title).toBe("Chris' birthday 🎂")
  })

  it('TC-BDAY-06: covers every year a long window touches, once each', () => {
    const events = birthdayOccurrences([owner], '2026-01-01T00:00:00.000Z', '2028-01-01T00:00:00.000Z')
    expect(events.map((event) => event.start_time)).toEqual([
      '2026-03-09T00:00:00.000Z',
      '2027-03-09T00:00:00.000Z',
    ])
    expect(new Set(events.map((event) => event.id)).size).toBe(2)
  })

  it('TC-BDAY-07: skips birthdays outside the window, and unusable dates', () => {
    expect(birthdayOccurrences([owner], '2026-04-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')).toEqual([])
    expect(birthdayOccurrences([{ key: 'x', name: 'No date', birthday: 'sometime' }], '2026-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')).toEqual([])
    expect(birthdayOccurrences([owner], '2026-05-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')).toEqual([])
  })

  it('TC-BDAY-09: shows on a day view whose window starts at local, not UTC, midnight', () => {
    // A New York day view asks for 04:00Z to 03:59Z the next morning. The
    // all-day occurrence starts at 00:00Z, before the window, yet covers it.
    const newYork = birthdayOccurrences([owner], '2026-03-09T04:00:00.000Z', '2026-03-10T03:59:59.999Z')
    expect(newYork.map((event) => event.start_time)).toEqual(['2026-03-09T00:00:00.000Z'])
    // A week view starting on the birthday, in Los Angeles.
    expect(birthdayOccurrences([owner], '2026-03-09T07:00:00.000Z', '2026-03-16T06:59:59.999Z')).toHaveLength(1)
    // The neighbouring days' windows still leave it out.
    expect(birthdayOccurrences([owner], '2026-03-10T04:00:00.000Z', '2026-03-11T03:59:59.999Z')).toEqual([])
    expect(birthdayOccurrences([owner], '2026-03-08T05:00:00.000Z', '2026-03-09T00:00:00.000Z')).toEqual([])
  })

  it('TC-BDAY-08: sorts by date so the feed merges cleanly', () => {
    const events = birthdayOccurrences([friend, owner], '2026-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')
    expect(events.map((event) => event.person.key)).toEqual(['me', 'c1'])
  })
})
