import { describe, it, expect } from 'vitest'

// Test the iCal parsing logic as pure functions

function unescapeICalText(text: string): string {
  return text
    .replace(/\\n/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
}

function parseICalDate(value: string): string {
  const clean = value.replace(/[^0-9TZ]/g, '')
  if (clean.length >= 15) {
    const y = clean.slice(0, 4)
    const m = clean.slice(4, 6)
    const d = clean.slice(6, 8)
    const h = clean.slice(9, 11)
    const mi = clean.slice(11, 13)
    const s = clean.slice(13, 15)
    const z = clean.endsWith('Z') ? 'Z' : ''
    return `${y}-${m}-${d}T${h}:${mi}:${s}${z || '.000Z'}`
  }
  if (clean.length >= 8) {
    const y = clean.slice(0, 4)
    const m = clean.slice(4, 6)
    const d = clean.slice(6, 8)
    return `${y}-${m}-${d}T00:00:00.000Z`
  }
  return new Date(value).toISOString()
}

interface ParsedVEvent {
  title: string
  description?: string
  location?: string
  start_time: string
  end_time: string
}

function parseVEvents(ics: string): ParsedVEvent[] {
  const events: ParsedVEvent[] = []
  const unfolded = ics.replace(/\r?\n[ \t]/g, '')
  const lines = unfolded.split(/\r?\n/)
  let inEvent = false
  let current: Partial<ParsedVEvent> = {}

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { inEvent = true; current = {}; continue }
    if (line === 'END:VEVENT') {
      inEvent = false
      if (current.title && current.start_time && current.end_time) {
        events.push(current as ParsedVEvent)
      }
      continue
    }
    if (!inEvent) continue
    const colonIdx = line.indexOf(':')
    if (colonIdx === -1) continue
    const prop = line.slice(0, colonIdx).split(';')[0].toUpperCase()
    const value = line.slice(colonIdx + 1)
    switch (prop) {
      case 'SUMMARY': current.title = unescapeICalText(value); break
      case 'DESCRIPTION': current.description = unescapeICalText(value); break
      case 'LOCATION': current.location = unescapeICalText(value); break
      case 'DTSTART': current.start_time = parseICalDate(value); break
      case 'DTEND': current.end_time = parseICalDate(value); break
    }
  }
  return events
}

describe('parseICalDate', () => {
  it('parses UTC datetime', () => {
    expect(parseICalDate('20260315T143000Z')).toBe('2026-03-15T14:30:00Z')
  })

  it('parses local datetime (no Z)', () => {
    expect(parseICalDate('20260315T143000')).toBe('2026-03-15T14:30:00.000Z')
  })

  it('parses all-day date', () => {
    expect(parseICalDate('20260315')).toBe('2026-03-15T00:00:00.000Z')
  })
})

describe('unescapeICalText', () => {
  it('unescapes newlines and commas', () => {
    expect(unescapeICalText('Line 1\\nLine 2\\, continued')).toBe('Line 1\nLine 2, continued')
  })
})

describe('parseVEvents', () => {
  it('parses a simple iCal file with one event', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'SUMMARY:Team Standup',
      'DTSTART:20260315T090000Z',
      'DTEND:20260315T093000Z',
      'LOCATION:Zoom',
      'DESCRIPTION:Daily standup meeting',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const events = parseVEvents(ics)
    expect(events).toHaveLength(1)
    expect(events[0].title).toBe('Team Standup')
    expect(events[0].start_time).toBe('2026-03-15T09:00:00Z')
    expect(events[0].end_time).toBe('2026-03-15T09:30:00Z')
    expect(events[0].location).toBe('Zoom')
    expect(events[0].description).toBe('Daily standup meeting')
  })

  it('parses multiple events', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'SUMMARY:Event A',
      'DTSTART:20260301T100000Z',
      'DTEND:20260301T110000Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:Event B',
      'DTSTART:20260302T140000Z',
      'DTEND:20260302T150000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const events = parseVEvents(ics)
    expect(events).toHaveLength(2)
    expect(events[0].title).toBe('Event A')
    expect(events[1].title).toBe('Event B')
  })

  it('skips events missing required fields', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'SUMMARY:No Times',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:Has Times',
      'DTSTART:20260301T100000Z',
      'DTEND:20260301T110000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const events = parseVEvents(ics)
    expect(events).toHaveLength(1)
    expect(events[0].title).toBe('Has Times')
  })

  it('handles DTSTART with parameters (e.g. TZID)', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'SUMMARY:TZ Event',
      'DTSTART;TZID=America/New_York:20260315T100000',
      'DTEND;TZID=America/New_York:20260315T110000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const events = parseVEvents(ics)
    expect(events).toHaveLength(1)
    expect(events[0].start_time).toBe('2026-03-15T10:00:00.000Z')
  })

  it('handles line folding (continuation lines)', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'SUMMARY:Very Long Event Title That Gets',
      ' Folded Across Lines',
      'DTSTART:20260315T100000Z',
      'DTEND:20260315T110000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')

    const events = parseVEvents(ics)
    expect(events).toHaveLength(1)
    expect(events[0].title).toBe('Very Long Event Title That GetsFolded Across Lines')
  })
})
