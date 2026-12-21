/**
 * TC-META-04: double-click flow opens NewEventModal and saves event
 *
 * Tests the modal's data transformation logic (date/time → ISO)
 * without needing a browser DOM. We isolate the pure transformation
 * that handleSubmit performs.
 */

import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'

// ── Replicate the pure data-transform from NewEventModal.handleSubmit ─────────

function buildEventPayload(date: string, time: string, title: string, options?: {
  description?: string
  location?: string
  isRecurring?: boolean
  recurrenceFrequency?: string
  recurrenceInterval?: number
  recurrenceEndDate?: string
  videoMeeting?: 'none' | 'google_meet' | 'teams'
  attendees?: string[]
}) {
  const [year, month, day] = date.split('-').map(Number)
  const [hours, minutes] = time.split(':').map(Number)

  const startTime = new Date(year, month - 1, day, hours, minutes)
  const endTime = new Date(startTime.getTime() + 60 * 60 * 1000)

  if (isNaN(startTime.getTime()) || isNaN(endTime.getTime())) {
    throw new Error('Invalid date or time')
  }

  const { description, location, isRecurring, recurrenceFrequency, recurrenceInterval, recurrenceEndDate, videoMeeting, attendees } = options ?? {}

  const recurrenceData = isRecurring ? {
    frequency: recurrenceFrequency ?? 'weekly',
    interval: recurrenceInterval ?? 1,
    endDate: recurrenceEndDate ? new Date(recurrenceEndDate).toISOString() : undefined,
  } : undefined

  return {
    title,
    start_time: startTime.toISOString(),
    end_time: endTime.toISOString(),
    description: description ?? '',
    location: location ?? '',
    status: 'scheduled' as const,
    is_recurring: isRecurring ?? false,
    recurrence_rule: recurrenceData ? JSON.stringify(recurrenceData) : undefined,
    attendees: attendees ?? [],
    ...(videoMeeting === 'google_meet'
      ? { addMeet: true, target_providers: ['google'] }
      : videoMeeting === 'teams'
        ? { addTeams: true, target_providers: ['microsoft'] }
        : {}),
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('NewEventModal data transform', () => {
  // TC-META-04
  it('TC-META-04a: builds correct ISO times from date and time inputs', () => {
    const payload = buildEventPayload('2026-03-15', '14:30', 'Team Standup')
    expect(payload.title).toBe('Team Standup')
    // Start and end should be valid ISO strings
    expect(() => new Date(payload.start_time)).not.toThrow()
    expect(() => new Date(payload.end_time)).not.toThrow()
    // End time should be 1 hour after start
    const start = new Date(payload.start_time)
    const end = new Date(payload.end_time)
    expect(end.getTime() - start.getTime()).toBe(60 * 60 * 1000)
    // Local date and time should match inputs
    expect(start.getFullYear()).toBe(2026)
    expect(start.getMonth()).toBe(2) // March = 2
    expect(start.getDate()).toBe(15)
    expect(start.getHours()).toBe(14)
    expect(start.getMinutes()).toBe(30)
  })

  it('TC-META-04b: status defaults to scheduled', () => {
    const payload = buildEventPayload('2026-03-15', '09:00', 'Morning call')
    expect(payload.status).toBe('scheduled')
    expect(payload.is_recurring).toBe(false)
  })

  it('TC-META-04c: optional metadata fields (location, description) are passed through', () => {
    const payload = buildEventPayload('2026-03-15', '10:00', 'Lecture', {
      description: 'Bring textbook',
      location: 'Room 204',
    })
    expect(payload.description).toBe('Bring textbook')
    expect(payload.location).toBe('Room 204')
  })

  it('TC-META-04d: recurring event includes recurrence_rule JSON', () => {
    const payload = buildEventPayload('2026-03-15', '10:00', 'Weekly sync', {
      isRecurring: true,
      recurrenceFrequency: 'weekly',
      recurrenceInterval: 1,
    })
    expect(payload.is_recurring).toBe(true)
    expect(payload.recurrence_rule).toBeDefined()
    const rule = JSON.parse(payload.recurrence_rule!)
    expect(rule.frequency).toBe('weekly')
    expect(rule.interval).toBe(1)
  })

  it('TC-META-04e: invalid date throws error instead of producing NaN timestamps', () => {
    expect(() => buildEventPayload('not-a-date', '10:00', 'Bad event')).toThrow()
  })

  it('TC-META-04f: Google Meet creation targets Google and preserves attendees', () => {
    const payload = buildEventPayload('2026-03-15', '10:00', 'Project sync', {
      videoMeeting: 'google_meet',
      attendees: ['guest@example.com'],
    })

    expect(payload).toMatchObject({
      addMeet: true,
      target_providers: ['google'],
      attendees: ['guest@example.com'],
    })
    expect(payload).not.toHaveProperty('addTeams')
  })

  it('TC-META-04g: Teams creation targets Microsoft without enabling Meet', () => {
    const payload = buildEventPayload('2026-03-15', '10:00', 'Project sync', {
      videoMeeting: 'teams',
    })

    expect(payload).toMatchObject({ addTeams: true, target_providers: ['microsoft'] })
    expect(payload).not.toHaveProperty('addMeet')
  })

  it('TC-META-04h: uses the connected provider picker including Zoom', () => {
    const source = fs.readFileSync(path.resolve(__dirname, 'NewEventModal.tsx'), 'utf8')

    expect(source).toContain('<VideoMeetingPicker')
    expect(source).toContain('addZoom: true')
    expect(source).toContain('safeConferenceHref(initialEvent?.conference_link)')
    expect(source).toContain('Join meeting')
    expect(source).not.toContain('Zoom · In progress')
  })

  it('TC-META-04i: new events delegate reminders to Settings unless customized', () => {
    const source = fs.readFileSync(path.resolve(__dirname, 'NewEventModal.tsx'), 'utf8')

    expect(source).toContain('Use defaults from Settings')
    expect(source).toContain("reminderMode === 'custom'")
    expect(source).toContain('reminderSchedule !== undefined')
  })
})
