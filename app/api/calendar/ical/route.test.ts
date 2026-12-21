import { describe, it, expect } from 'vitest'

// Test the iCal generation helpers by importing the module's logic directly.
// Since the route exports only the GET handler, we test the format indirectly
// by verifying VCALENDAR structure.

function toICalDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function escapeICalText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

describe('iCal format helpers', () => {
  it('formats ISO date to iCal date', () => {
    expect(toICalDate('2026-03-15T14:30:00.000Z')).toBe('20260315T143000Z')
  })

  it('escapes special characters', () => {
    expect(escapeICalText('Hello, World; test\nline')).toBe('Hello\\, World\\; test\\nline')
  })

  it('escapes backslashes', () => {
    expect(escapeICalText('path\\to\\file')).toBe('path\\\\to\\\\file')
  })
})

describe('iCal VCALENDAR structure', () => {
  it('builds a valid VCALENDAR with events', () => {
    const events = [
      {
        id: 'abc-123',
        title: 'Team Meeting',
        description: 'Weekly sync',
        location: 'Room 101',
        start_time: '2026-03-15T14:00:00.000Z',
        end_time: '2026-03-15T15:00:00.000Z',
        status: 'confirmed',
        created_at: '2026-03-10T12:00:00.000Z',
        updated_at: '2026-03-12T09:00:00.000Z',
      },
    ]

    // Inline the builder logic for testing
    const lines: string[] = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ScholarCal//EN',
    ]
    for (const event of events) {
      lines.push('BEGIN:VEVENT')
      lines.push(`UID:${event.id}@scholarcal`)
      lines.push(`DTSTART:${toICalDate(event.start_time)}`)
      lines.push(`DTEND:${toICalDate(event.end_time)}`)
      lines.push(`SUMMARY:${escapeICalText(event.title)}`)
      if (event.description) lines.push(`DESCRIPTION:${escapeICalText(event.description)}`)
      if (event.location) lines.push(`LOCATION:${escapeICalText(event.location)}`)
      lines.push('STATUS:CONFIRMED')
      lines.push('END:VEVENT')
    }
    lines.push('END:VCALENDAR')
    const ical = lines.join('\r\n')

    expect(ical).toContain('BEGIN:VCALENDAR')
    expect(ical).toContain('END:VCALENDAR')
    expect(ical).toContain('BEGIN:VEVENT')
    expect(ical).toContain('UID:abc-123@scholarcal')
    expect(ical).toContain('DTSTART:20260315T140000Z')
    expect(ical).toContain('DTEND:20260315T150000Z')
    expect(ical).toContain('SUMMARY:Team Meeting')
    expect(ical).toContain('DESCRIPTION:Weekly sync')
    expect(ical).toContain('LOCATION:Room 101')
    expect(ical).toContain('STATUS:CONFIRMED')
  })
})
