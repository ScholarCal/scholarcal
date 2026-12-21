import { describe, expect, it } from 'vitest'
import { formatAssistantEvents } from './formatEvents'
import { NamedSpanResolver } from './namedSpans'
import {
  AssistantEventGatherer,
  NamedSpanEventSelector,
  TitleMatchEventSelector,
  createAssistantEventGatherer,
} from './selectors'
import { SupabaseAssistantEventReader, type AssistantEventQuery } from './supabaseEventReader'
import { DistinctiveTitleTerms, titleMatches } from './titleTerms'
import type { AssistantEventReader, AssistantEventRow, EventSelector } from './types'

const TIMEZONE = 'America/New_York'
// Monday, November 30, 2026, 11:11 PM in New York: when the owner asked.
const NOW = new Date('2026-12-01T04:11:00.000Z')

function event(id: string, title: string, startIso: string, minutes = 60, extra: Partial<AssistantEventRow> = {}): AssistantEventRow {
  return {
    id,
    title,
    start_time: startIso,
    end_time: new Date(Date.parse(startIso) + minutes * 60_000).toISOString(),
    ...extra,
  }
}

/** An in-memory calendar behind the reader interface. */
class FakeReader implements AssistantEventReader {
  constructor(private readonly rows: AssistantEventRow[], private readonly nearbyLimit = 40) {}

  private sorted() {
    return this.rows.slice().sort((left, right) => left.start_time.localeCompare(right.start_time))
  }

  async nearby(now: Date) {
    return this.sorted().filter((row) => row.start_time >= now.toISOString()).slice(0, this.nearbyLimit)
  }

  async overlapping(span: { startIso: string; endIso: string }, limit: number) {
    return this.sorted().filter((row) => row.start_time < span.endIso && row.end_time > span.startIso).slice(0, limit)
  }

  async titled(patterns: readonly string[], span: { startIso: string; endIso: string }, limit: number) {
    return this.sorted()
      .filter((row) => row.start_time >= span.startIso && row.start_time < span.endIso)
      .filter((row) => patterns.some((pattern) => titleMatches(row.title, pattern)))
      .slice(0, limit)
  }
}

/** A calendar as busy as the owner's: six events every day for six weeks. */
function busyCalendar(): AssistantEventRow[] {
  const rows: AssistantEventRow[] = []
  for (let day = 0; day < 42; day += 1) {
    for (let slot = 0; slot < 6; slot += 1) {
      const start = new Date(Date.UTC(2026, 11, 1 + day, 13 + slot * 2)).toISOString()
      rows.push(event(`class-${day}-${slot}`, `Lecture ${slot + 1}`, start))
    }
  }
  return rows
}

function labels(text: string, now = NOW) {
  return new NamedSpanResolver().resolve(text, now, TIMEZONE).map((span) => span.label)
}

describe('NamedSpanResolver (AST-013)', () => {
  it('TC-AST-CTX-3: reads a month and day in the owner\'s words', () => {
    expect(labels('what events do I have for december 16?')).toEqual(['Wed, Dec 16, 2026'])
    expect(labels('anything on Dec 16th, 2026')).toEqual(['Wed, Dec 16, 2026'])
    expect(labels('the 16th of december')).toEqual(['Wed, Dec 16, 2026'])
    expect(labels('what is on 2026-12-16')).toEqual(['Wed, Dec 16, 2026'])
  })

  it('TC-AST-CTX-4: a named day covers that whole day in the owner\'s timezone', () => {
    const [span] = new NamedSpanResolver().resolve('december 16', NOW, TIMEZONE)
    expect(span).toMatchObject({
      startIso: '2026-12-16T05:00:00.000Z',
      endIso: '2026-12-17T05:00:00.000Z',
      singleDay: true,
    })
  })

  it('TC-AST-CTX-5: reads weekdays, relative days, a whole month and a week', () => {
    // "Today" is Monday, November 30 for the owner, although it is December 1 in UTC.
    expect(labels('i also have an exam this friday for calculus')).toEqual(['Fri, Dec 4, 2026'])
    expect(labels('what about tomorrow')).toEqual(['Tue, Dec 1, 2026'])
    expect(labels('next friday')).toEqual(['Fri, Dec 4, 2026', 'Fri, Dec 11, 2026'])
    expect(labels('do u see my cop3410c exam in december?')).toEqual(['December 2026'])
    expect(labels('what do I have next week')).toEqual(['next week'])
  })

  it('TC-AST-CTX-6: a date with no year is the coming one unless it only just passed', () => {
    expect(labels('january 5')).toEqual(['Tue, Jan 5, 2027'])
    expect(labels('what did I have on november 28')).toEqual(['Sat, Nov 28, 2026'])
  })

  it('TC-AST-CTX-7: ordinary words and impossible dates name nothing', () => {
    expect(labels('i may march over to the gym')).toEqual([])
    expect(labels('february 30')).toEqual([])
    expect(labels('move my 2 pm call')).toEqual([])
  })
})

describe('DistinctiveTitleTerms (AST-013)', () => {
  const patterns = (text: string) => new DistinctiveTitleTerms().extract(text).map((term) => term.pattern)

  it('TC-AST-CTX-8: keeps the course code and the words that name an event', () => {
    expect(patterns('do u see my cop3410c exam in december?')).toEqual(['%cop%3410c%', '%exam%'])
  })

  it('TC-AST-CTX-9: a course code matches the title with or without a space', () => {
    expect(titleMatches('COP 3410C Final Exam', '%cop%3410c%')).toBe(true)
    expect(titleMatches('COP3410C - Exam 3', '%cop%3410c%')).toBe(true)
    expect(titleMatches('MAC2311 Quiz', '%cop%3410c%')).toBe(false)
  })

  it('TC-AST-CTX-10: a message made only of everyday words gives no terms', () => {
    expect(patterns('what do I have tomorrow morning?')).toEqual([])
  })
})

describe('event selectors (AST-013)', () => {
  it('TC-AST-CTX-11: a day past the nearest events is still loaded when the owner names it', async () => {
    const rows = [...busyCalendar(), event('dec-16-dentist', 'Dentist', '2026-12-16T15:30:00.000Z')]
    const gatherer = createAssistantEventGatherer(new FakeReader(rows))

    const withoutTheDay = await gatherer.gather({ text: 'what do I have coming up?', now: NOW, timezone: TIMEZONE })
    expect(withoutTheDay.events.map((row) => row.id)).not.toContain('dec-16-dentist')

    const selection = await gatherer.gather({ text: 'what events do I have for december 16?', now: NOW, timezone: TIMEZONE })
    expect(selection.events.map((row) => row.id)).toContain('dec-16-dentist')
    expect(selection.coverage).toEqual([
      expect.objectContaining({ complete: true, count: 7, span: expect.objectContaining({ label: 'Wed, Dec 16, 2026' }) }),
    ])
  })

  it('TC-AST-CTX-12: an event the owner names by its title is found weeks away', async () => {
    const rows = [
      ...busyCalendar(),
      event('cop-homework', 'COP3410C Assignment 9', '2026-12-03T04:59:00.000Z'),
      event('cop-exam', 'COP 3410C Final Exam', '2026-12-14T15:00:00.000Z'),
    ]
    const selection = await new TitleMatchEventSelector(new FakeReader(rows))
      .select({ text: 'do u see my cop3410c exam in december?', now: NOW, timezone: TIMEZONE })

    // The title that matches both words is ranked ahead of the one that matches one.
    expect(selection.events.map((row) => row.id)).toEqual(['cop-exam', 'cop-homework'])
  })

  it('AST-036/037 reaches distant dates and reads a dense day in stable pages', async () => {
    const rows = Array.from({ length: 521 }, (_, i) => event(String(i), 'Lecture', '2030-06-10T14:00:00.000Z'))
    rows.push(event('past', 'History', '2019-06-10T14:00:00.000Z'))
    const query = () => {
      let result = rows
      const builder = {
        or: () => builder, order: () => builder,
        lt: (_: string, end: string) => { result = result.filter(r => r.start_time < end); return builder },
        gt: (_: string, start: string) => { result = result.filter(r => r.end_time > start); return builder },
        range: async (from: number, to: number) => ({ data: result.slice(from, to + 1), error: null }),
      }
      return builder as unknown as AssistantEventQuery
    }
    const selection = await new NamedSpanEventSelector(new SupabaseAssistantEventReader(query))
      .select({ text: 'June 10, 2030 and 2019-06-10', now: NOW, timezone: TIMEZONE })
    expect(new Set(selection.events.map(row => row.id)).size).toBe(522)
    expect(selection.coverage.map(item => item.count).sort()).toEqual([1, 521])
    expect(labels('in February 2032')).toEqual(['February 2032'])
    expect(labels('2030-01-01 2030-01-02 2030-01-03 2030-01-04 2030-01-05 2030-01-06 2030-01-07')).toHaveLength(7)
    const summary = formatAssistantEvents(selection, { timezone: TIMEZONE, sharedCalendarName: () => null })
    expect(summary).toContain('521 events')
    expect(summary).toContain('summarized')
  })

  it('TC-AST-CTX-13: a named day with nothing on it is reported as empty, not left out', async () => {
    const selection = await new NamedSpanEventSelector(new FakeReader([]))
      .select({ text: 'december 16', now: NOW, timezone: TIMEZONE })
    expect(selection.coverage).toEqual([expect.objectContaining({ complete: true, count: 0 })])
  })

  it('TC-AST-CTX-14: a month includes every overlapping event', async () => {
    const selection = await new NamedSpanEventSelector(new FakeReader(busyCalendar()))
      .select({ text: 'what is going on in december', now: NOW, timezone: TIMEZONE })
    expect(selection.events).toHaveLength(186)
    expect(selection.coverage[0]).toMatchObject({ complete: true, count: 186 })
  })

  it('TC-AST-CTX-21: a trip or overnight event that began earlier is on the day it runs through', async () => {
    const rows = [
      event('trip', 'Trip to Orlando', '2026-12-15T05:00:00.000Z', 3 * 1440, { all_day: true }),
      event('overnight', 'Night shift', '2026-12-16T03:00:00.000Z', 480),
      event('day-before', 'Ends at midnight', '2026-12-15T05:00:00.000Z', 1440, { all_day: true }),
    ]
    const selection = await new NamedSpanEventSelector(new FakeReader(rows))
      .select({ text: 'what is on december 16', now: NOW, timezone: TIMEZONE })

    expect(selection.events.map((row) => row.id).sort()).toEqual(['overnight', 'trip'])
    expect(selection.coverage[0]).toMatchObject({ complete: true, count: 2 })
  })

  it('TC-AST-CTX-22: a month includes earlier days too', async () => {
    const midMonth = new Date('2026-12-20T17:00:00.000Z')
    const rows = [
      event('gone', 'Exam on the 3rd', '2026-12-03T15:00:00.000Z'),
      event('going', 'Trip', '2026-12-19T05:00:00.000Z', 3 * 1440, { all_day: true }),
      event('ahead', 'Dinner', '2026-12-23T23:00:00.000Z'),
    ]
    const selection = await new NamedSpanEventSelector(new FakeReader(rows))
      .select({ text: 'what is left in december', now: midMonth, timezone: TIMEZONE })

    expect(selection.events.map((row) => row.id)).toEqual(['gone', 'going', 'ahead'])
    expect(selection.coverage[0].span).toMatchObject({ label: 'December 2026', startIso: '2026-12-01T05:00:00.000Z' })
  })

  it('TC-AST-CTX-15: one failing selector does not lose the others, and repeats are merged in date order', async () => {
    const first = event('a', 'First', '2026-12-02T15:00:00.000Z')
    const second = event('b', 'Second', '2026-12-01T15:00:00.000Z')
    const selector = (events: AssistantEventRow[]): EventSelector => ({ select: async () => ({ events, coverage: [] }) })
    const failing: EventSelector = { select: async () => { throw new Error('read failed') } }

    const selection = await new AssistantEventGatherer([selector([first]), failing, selector([second, first])])
      .gather({ text: '', now: NOW, timezone: TIMEZONE })

    expect(selection.events.map((row) => row.id)).toEqual(['b', 'a'])
  })
})

describe('SupabaseAssistantEventReader', () => {
  function recordingQuery() {
    const calls: string[] = []
    const builder: AssistantEventQuery = {
      gte(column, value) { calls.push(`gte ${column} ${value}`); return builder },
      lt(column, value) { calls.push(`lt ${column} ${value}`); return builder },
      gt(column, value) { calls.push(`gt ${column} ${value}`); return builder },
      lte(column, value) { calls.push(`lte ${column} ${value}`); return builder },
      or(filters) { calls.push(`or ${filters}`); return builder },
      order(column, { ascending }) { calls.push(`order ${column} ${ascending ? 'asc' : 'desc'}`); return builder },
      range: async () => ({ data: [], error: null }),
      limit(count) { calls.push(`limit ${count}`); return Promise.resolve({ data: [], error: null }) },
    }
    return { calls, query: () => builder }
  }

  it('TC-AST-CTX-16: a title search is a filter on the title inside the time range', async () => {
    const { calls, query } = recordingQuery()
    await new SupabaseAssistantEventReader(query).titled(
      ['%cop%3410c%', '%exam%'],
      { startIso: '2026-11-17T00:00:00.000Z', endIso: '2027-12-01T00:00:00.000Z' },
      120,
    )
    expect(calls).toEqual([
      'or status.is.null,status.not.in.(canceled,cancelled)',
      'or title.ilike.%cop%3410c%,title.ilike.%exam%',
      'gte start_time 2026-11-17T00:00:00.000Z',
      'lt start_time 2027-12-01T00:00:00.000Z',
      'order start_time asc',
      'limit 120',
    ])
  })

  it('TC-AST-CTX-23: a named day is read by overlap, not by start time alone', async () => {
    const { calls, query } = recordingQuery()
    await new SupabaseAssistantEventReader(query).overlapping(
      { startIso: '2026-12-16T05:00:00.000Z', endIso: '2026-12-17T05:00:00.000Z' },
      40,
    )
    expect(calls).toEqual([
      'or status.is.null,status.not.in.(canceled,cancelled)',
      'lt start_time 2026-12-17T05:00:00.000Z',
      'gt end_time 2026-12-16T05:00:00.000Z',
      'order start_time asc',
      'limit 40',
    ])
  })

  it('TC-AST-CTX-17: a pattern with anything but letters, digits and % never reaches the filter', async () => {
    const { calls, query } = recordingQuery()
    const rows = await new SupabaseAssistantEventReader(query).titled(
      ['%exam%,user_id.neq.x', '%a)b%'],
      { startIso: '2026-11-17T00:00:00.000Z', endIso: '2027-12-01T00:00:00.000Z' },
      120,
    )
    expect(rows).toEqual([])
    expect(calls).toEqual([])
  })
})

describe('formatAssistantEvents (AST-013)', () => {
  const options = { timezone: TIMEZONE, sharedCalendarName: (id: string) => (id === 'cal-1' ? 'Roommates' : null) }

  it('TC-AST-CTX-18: every event is listed under its date in the owner\'s timezone', () => {
    const text = formatAssistantEvents({
      events: [
        event('e1', 'Calculus', '2026-12-16T14:00:00.000Z', 75, { location: 'MSB 120', source: 'schedule_upload_ai' }),
        event('e2', 'Movie night', '2026-12-17T01:00:00.000Z', 120, { shared_calendar_id: 'cal-1' }),
        event('e3', 'COP 3410C Final Exam', '2026-12-17T05:00:00.000Z', 1440, { all_day: true }),
      ],
      coverage: [],
    }, options)

    expect(text).toContain('Wed, Dec 16, 2026:\n• id: e1 | "Calculus" 9:00 AM – 10:15 AM @ MSB 120 [schedule_upload_ai] [Personal]')
    // 1:00 AM UTC on the 17th is still the evening of the 16th in New York.
    expect(text).toContain('• id: e2 | "Movie night" 8:00 PM – 10:00 PM [Shared: Roommates]')
    expect(text).toContain('Thu, Dec 17, 2026:\n• id: e3 | "COP 3410C Final Exam" all day [Personal]')
    expect(text.match(/Wed, Dec 16, 2026:/g)).toHaveLength(1)
  })

  it('TC-AST-CTX-24: an all-day event over several days says the day it runs through', () => {
    const text = formatAssistantEvents({
      events: [event('trip', 'Trip to Orlando', '2026-12-15T05:00:00.000Z', 3 * 1440, { all_day: true })],
      coverage: [],
    }, options)
    expect(text).toContain('Tue, Dec 15, 2026:\n• id: trip | "Trip to Orlando" all day through Thu, Dec 17, 2026 [Personal]')
  })

  it('TC-AST-CTX-19: says whether a named day is complete, empty, or cut off', () => {
    const span = (label: string) => ({ startIso: '', endIso: '', label, singleDay: true })
    const text = formatAssistantEvents({
      events: [],
      coverage: [
        { span: span('Wed, Dec 16, 2026'), complete: true, count: 0 },
        { span: span('Fri, Dec 4, 2026'), complete: true, count: 5 },
        { span: span('December 2026'), complete: false, count: 60, loadedThroughIso: '2026-12-10T23:00:00.000Z' },
      ],
    }, options)

    expect(text).toContain('• Wed, Dec 16, 2026: no events.')
    expect(text).toContain('• Fri, Dec 4, 2026: every event is listed below (5).')
    expect(text).toContain('• December 2026: only the first 60 events are listed below through Thu, Dec 10, 2026; there may be more after that.')
  })

  it('TC-AST-CTX-20: nothing gathered writes no section', () => {
    expect(formatAssistantEvents({ events: [], coverage: [] }, options)).toBe('')
  })
})
