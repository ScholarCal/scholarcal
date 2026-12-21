/**
 * Birthdays on the calendar, worked out rather than stored.
 *
 * A birthday is one date that repeats forever; writing a row per person per year
 * would mean thousands of rows to keep in step whenever someone corrects their
 * date. The feed generates the occurrences inside the window being viewed, the
 * same way public holidays are merged in.
 */

export type BirthdayPerson = {
  /** Stable within a feed: the contact row id, or the user id for the owner. */
  key: string
  name: string
  /** ISO date, YYYY-MM-DD. The year is the year of birth, when it is known. */
  birthday: string
  /** The account owner's own birthday reads differently from a friend's. */
  self?: boolean
}

export type BirthdayOccurrence = {
  id: string
  title: string
  /** Midnight UTC on the day, exclusive next midnight — the all-day shape the feed uses. */
  start_time: string
  end_time: string
  all_day: true
  person: BirthdayPerson
  /** Age being turned, when the year of birth is known and in the past. */
  turningAge: number | null
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 24 * 60 * 60 * 1000

export type ParsedBirthday = { year: number | null; month: number; day: number }

/**
 * Parse a stored birthday. A year of 0001 (or one clearly used as a placeholder)
 * means "day and month only", so nobody's age is guessed from a filler year.
 */
export function parseBirthday(value: string | null | undefined): ParsedBirthday | null {
  if (typeof value !== 'string') return null
  const match = ISO_DATE.exec(value.trim())
  if (!match) return null
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  // Reject impossible dates like 31 February, allowing 29 February in any year.
  const probeYear = month === 2 && day === 29 ? 2024 : 2001
  const probe = new Date(Date.UTC(probeYear, month - 1, day))
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null
  return { year: year > 1900 ? year : null, month, day }
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/** The day a birthday falls on in a given year. 29 February moves to 28 February elsewhere. */
export function birthdayDateInYear(parsed: ParsedBirthday, year: number): Date {
  const isLeapDay = parsed.month === 2 && parsed.day === 29
  const day = isLeapDay && !isLeapYear(year) ? 28 : parsed.day
  return new Date(Date.UTC(year, parsed.month - 1, day))
}

export function birthdayTitle(person: BirthdayPerson, turningAge: number | null): string {
  if (person.self) return turningAge === null ? 'Your birthday 🎂' : `Your birthday 🎂 (turning ${turningAge})`
  const name = person.name.trim() || 'Someone'
  const possessive = name.endsWith('s') ? `${name}'` : `${name}'s`
  return turningAge === null ? `${possessive} birthday 🎂` : `${possessive} birthday 🎂 (turning ${turningAge})`
}

/**
 * Every birthday whose day overlaps [startIso, endIso). One entry per person per
 * year touched by the window, so a year-long view still shows each once.
 *
 * Overlap, not "starts inside": the occurrence is the UTC day, while the window
 * is the viewer's local day. A New York day view runs 04:00Z to 04:00Z, so a
 * starts-inside test dropped every birthday from day views and the events
 * panel west of UTC. The client places all-day events by their date portion.
 */
export function birthdayOccurrences(
  people: BirthdayPerson[],
  startIso: string,
  endIso: string,
): BirthdayOccurrence[] {
  const start = new Date(startIso)
  const end = new Date(endIso)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return []

  const occurrences: BirthdayOccurrence[] = []
  const seen = new Set<string>()

  for (const person of people) {
    const parsed = parseBirthday(person.birthday)
    if (!parsed) continue

    for (let year = start.getUTCFullYear(); year <= end.getUTCFullYear(); year += 1) {
      const date = birthdayDateInYear(parsed, year)
      if (date.getTime() + DAY_MS <= start.getTime() || date >= end) continue

      const id = `birthday:${person.key}:${year}`
      if (seen.has(id)) continue
      seen.add(id)

      const turningAge = parsed.year !== null && year > parsed.year ? year - parsed.year : null
      occurrences.push({
        id,
        title: birthdayTitle(person, turningAge),
        start_time: date.toISOString(),
        end_time: new Date(date.getTime() + DAY_MS).toISOString(),
        all_day: true,
        person,
        turningAge,
      })
    }
  }

  return occurrences.sort((a, b) => a.start_time.localeCompare(b.start_time))
}
