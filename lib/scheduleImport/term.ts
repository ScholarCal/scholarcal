import type { ParsedRecurringScheduleEvent } from './parseScheduleSources'

export type Term = { term_start?: string | null; term_end?: string | null }
type Timetable = Term & { events: ParsedRecurringScheduleEvent[]; warnings?: string[] }

export function isDate(value: string) {
  const date = new Date(value + 'T12:00:00Z')
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
}

export function combineTerms(terms: Term[]): Term {
  function unique(key: keyof Term) {
    const dates = new Set(terms.map(t => t[key]).filter((v): v is string => typeof v === 'string' && isDate(v)))
    return dates.size === 1 ? [...dates][0] : null
  }
  return { term_start: unique('term_start'), term_end: unique('term_end') }
}

export function printedTerm(text: string): Term {
  const match = /(?:semester|quarter|trimester|term|dates?)\s*:?\s*(\d{4}-\d\d-\d\d)\s*(?:to|through|[-–—])\s*(\d{4}-\d\d-\d\d)/i.exec(text)
  return { term_start: match?.[1], term_end: match?.[2] }
}

// Only consume formats whose weekly semantics are explicit. Other exports go
// through the same document reader used for irregular PDF and image layouts.
export function parseTextTimetable(text: string): Timetable | null {
  if (/BEGIN:VCALENDAR/i.test(text)) return weeklyCalendar(text)
  const [header, ...lines] = text.trim().split(/\r?\n/)
  const keys = header.toLowerCase().split(',').map(key => key.trim())
  if (!['title', 'day_of_week', 'start_time', 'end_time'].every(key => keys.includes(key)) || text.includes('"')) return null
  const events: ParsedRecurringScheduleEvent[] = []
  const terms: Term[] = []
  for (const line of lines) {
    if (!line.trim()) continue
    const fields = line.split(',').map(value => value.trim())
    if (fields.length !== keys.length) return null
    const row = Object.fromEntries(keys.map((key, i) => [key, fields[i]]))
    const { title, day_of_week, start_time, end_time, location } = row
    if (!/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/.test(day_of_week)
        || ![start_time,end_time].every(t => /^\d\d:\d\d$/.test(t))) return null
    events.push({ title, day_of_week, start_time, end_time, location })
    terms.push({ term_start: row.term_start, term_end: row.term_end })
  }
  return { events, ...combineTerms(terms) }
}

const weekdays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
function weeklyCalendar(text: string): Timetable | null {
  const events: ParsedRecurringScheduleEvent[] = []
  const starts: string[] = []
  const ends: string[] = []
  const zones = new Set<string>()
  for (const block of text.replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1)) {
    const event = block.split('END:VEVENT')[0]
    const title = /^SUMMARY:(.+)$/m.exec(event)?.[1]
    const start = /^DTSTART(?:;TZID=([^:]+))?:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)00$/m.exec(event)
    const end = /^DTEND(?:;TZID=([^:]+))?:(\d{8})T(\d\d)(\d\d)00$/m.exec(event)
    const rule = /^RRULE:(.+)$/m.exec(event)?.[1]
    if (!title || !start || !end || !rule || /EXDATE|RDATE|RECURRENCE-ID/.test(event)) return null
    if (start[1] !== end[1] || end[2] !== start[2]+start[3]+start[4]) return null
    if (start[1]) zones.add(start[1])
    if (!rule.split(';').includes('FREQ=WEEKLY') || !rule.split(';').every(part => /^(FREQ=WEEKLY|INTERVAL=1|BYDAY=[A-Z,]+|UNTIL=\d{8}(T\d{6}Z?)?)$/.test(part))) return null
    const date = [start[2], start[3], start[4]].join('-')
    if (!isDate(date)) return null
    starts.push(date)
    const until = /UNTIL=(\d{4})(\d\d)(\d\d)/.exec(rule)
    if (until) ends.push(until.slice(1).join('-'))
    const days = /BYDAY=([A-Z,]+)/.exec(rule)?.[1].split(',') ?? [weekdays[new Date(date).getUTCDay()].slice(0,2).toUpperCase()]
    for (const code of days) {
      const day = weekdays.find(d => d.slice(0,2).toUpperCase() === code)
      if (!day) return null
      events.push({ title, day_of_week: day, start_time: start[5]+':'+start[6], end_time: end[3]+':'+end[4], location: /^LOCATION:(.+)$/m.exec(event)?.[1] })
    }
  }
  return events.length ? {
    events, term_start: starts.sort()[0], term_end: ends.length === starts.length ? ends.sort().at(-1) : null,
    warnings: ['Check the term against the first meeting and recurrence limits.' + (zones.size ? ' File time zone: ' + [...zones].join(', ') : '')],
  } : null
}
