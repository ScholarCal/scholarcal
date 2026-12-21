import { describe, expect, it, vi } from 'vitest'
import { GoogleCalendarMcp, GoogleMcpUnexpandedSeriesError, eventBusyWindow } from './calendar'
import { dateInZone, wallTimeInZone, wallTimeToInstant } from './wallTime'

function caller(answer: (name: string, args: Record<string, unknown>) => unknown) {
  const callTool = vi.fn(async (name: string, args: Record<string, unknown>) => answer(name, args))
  return { callTool }
}

describe('wall-time helpers', () => {
  it('converts an instant to wall-clock time in a zone and back', () => {
    expect(wallTimeInZone('2026-11-25T14:00:00Z', 'America/Chicago')).toBe('2026-11-25T08:00:00')
    expect(wallTimeToInstant('2026-11-25T08:00:00', 'America/Chicago')).toBe('2026-11-25T14:00:00.000Z')
    expect(dateInZone('2026-11-26T03:00:00Z', 'America/Los_Angeles')).toBe('2026-11-25')
  })

  it('settles the offset on a daylight-saving day', () => {
    // 2026-03-08 is the US spring-forward day; 10:00 is after the jump (CDT, UTC-5).
    expect(wallTimeToInstant('2026-03-08T10:00:00', 'America/Chicago')).toBe('2026-03-08T15:00:00.000Z')
  })
})

describe('GoogleCalendarMcp.createEventArgs', () => {
  it('sends wall-clock times in the event zone and mirrors the REST reminder and notification rules', () => {
    const args = GoogleCalendarMcp.createEventArgs('primary', {
      title: 'Office hours',
      startTime: '2026-11-25T15:00:00Z',
      endTime: '2026-11-25T16:00:00Z',
      timezone: 'America/New_York',
      attendees: ['a@b.com', ''],
      addMeet: true,
      reminderMinutes: [10],
      recurrenceRule: 'FREQ=WEEKLY',
      description: 'Room 4',
    })
    expect(args).toMatchObject({
      calendarId: 'primary',
      summary: 'Office hours',
      timeZone: 'America/New_York',
      startTime: '2026-11-25T10:00:00',
      endTime: '2026-11-25T11:00:00',
      useDefaultReminders: false,
      overrideReminders: [{ method: 'popup', minutes: 10 }],
      recurrenceData: ['RRULE:FREQ=WEEKLY'],
      attendees: [{ email: 'a@b.com' }],
      notificationLevel: 'ALL',
      addGoogleMeetUrl: true,
      description: 'Room 4',
    })
  })

  it('sends all-day events as dates and invites nobody without attendees', () => {
    const args = GoogleCalendarMcp.createEventArgs('cal-2', {
      title: 'Exam week',
      startTime: '2026-12-07T06:00:00Z',
      endTime: '2026-12-12T06:00:00Z',
      timezone: 'America/Chicago',
      allDay: true,
    })
    expect(args).toMatchObject({ allDay: true, startTime: '2026-12-07T00:00:00', endTime: '2026-12-12T00:00:00', notificationLevel: 'NONE' })
    expect(args).not.toHaveProperty('addGoogleMeetUrl')
  })
})

describe('eventBusyWindow', () => {
  const base = { start: { dateTime: '2026-11-25T15:00:00Z' }, end: { dateTime: '2026-11-25T16:00:00Z' } }

  it('counts an ordinary event as busy', () => {
    expect(eventBusyWindow(base, 'primary', 'UTC')).toEqual({ calendarId: 'primary', start: '2026-11-25T15:00:00.000Z', end: '2026-11-25T16:00:00.000Z' })
  })

  it('leaves out cancelled, free and declined events, like Google free/busy', () => {
    expect(eventBusyWindow({ ...base, status: 'cancelled' }, 'primary', 'UTC')).toBeNull()
    expect(eventBusyWindow({ ...base, availability: 'AVAILABILITY_FREE' }, 'primary', 'UTC')).toBeNull()
    expect(eventBusyWindow({ ...base, transparency: 'transparent' }, 'primary', 'UTC')).toBeNull()
    expect(eventBusyWindow({ ...base, attendees: [{ self: true, responseStatus: 'declined' }] }, 'primary', 'UTC')).toBeNull()
  })

  it('reads a wall-clock time in the calendar zone', () => {
    const window = eventBusyWindow({ start: { dateTime: '2026-11-25T09:00:00' }, end: { dateTime: '2026-11-25T10:00:00' } }, 'primary', 'America/Chicago')
    expect(window?.start).toBe('2026-11-25T15:00:00.000Z')
  })
})

describe('GoogleCalendarMcp', () => {
  const window = { start: new Date('2026-11-25T00:00:00Z'), end: new Date('2026-11-26T00:00:00Z') }

  it('collects busy time across pages', async () => {
    const tools = caller((_name, args) => args.pageToken
      ? { events: [{ start: { dateTime: '2026-11-25T18:00:00Z' }, end: { dateTime: '2026-11-25T19:00:00Z' } }] }
      : { events: [{ start: { dateTime: '2026-11-25T15:00:00Z' }, end: { dateTime: '2026-11-25T16:00:00Z' } }], nextPageToken: 'p2' })
    const busy = await new GoogleCalendarMcp(tools).busyWindows(['primary'], window)
    expect(busy).toHaveLength(2)
    expect(tools.callTool).toHaveBeenCalledTimes(2)
  })

  it('fails closed when a repeating event comes back without its occurrences', async () => {
    const tools = caller(() => ({ events: [{ recurrence: ['RRULE:FREQ=DAILY'], start: { dateTime: '2026-11-01T15:00:00Z' }, end: { dateTime: '2026-11-01T16:00:00Z' } }] }))
    await expect(new GoogleCalendarMcp(tools).busyWindows(['primary'], window)).rejects.toBeInstanceOf(GoogleMcpUnexpandedSeriesError)
  })

  it('counts an occurrence of a repeating event as busy', async () => {
    const tools = caller(() => ({ events: [{ recurringEventId: 'series', start: { dateTime: '2026-11-25T15:00:00Z' }, end: { dateTime: '2026-11-25T16:00:00Z' } }] }))
    await expect(new GoogleCalendarMcp(tools).busyWindows(['primary'], window)).resolves.toHaveLength(1)
  })

  it('stops after a few pages instead of draining the daily quota', async () => {
    const tools = caller(() => ({ events: [], nextPageToken: 'more' }))
    await expect(new GoogleCalendarMcp(tools).busyWindows(['primary'], window)).rejects.toThrow('GOOGLE_MCP_TOO_MANY_EVENTS')
    expect(tools.callTool).toHaveBeenCalledTimes(4)
  })

  it('creates an event and reports a Meet link that is still being made as pending', async () => {
    const tools = caller(() => ({ event: { id: 'evt-1', htmlLink: 'https://calendar.google.com/e/1', conferenceData: {} } }))
    const result = await new GoogleCalendarMcp(tools).createEvent('primary', {
      title: 'Chat', startTime: '2026-11-25T15:00:00Z', endTime: '2026-11-25T15:30:00Z', addMeet: true,
    })
    expect(result).toMatchObject({ googleEventId: 'evt-1', calendarId: 'primary', conferencing: { type: 'meet', status: 'pending' } })
  })

  it('finds an event an earlier attempt created, by title and time', async () => {
    const tools = caller(() => ({
      events: [
        { id: 'other', summary: 'Chat', start: { dateTime: '2026-11-25T16:00:00Z' }, end: { dateTime: '2026-11-25T16:30:00Z' } },
        { id: 'evt-1', summary: 'Chat', start: { dateTime: '2026-11-25T15:00:00Z' }, end: { dateTime: '2026-11-25T15:30:00Z' } },
      ],
    }))
    const found = await new GoogleCalendarMcp(tools).findCreatedEvent('primary', {
      title: 'Chat', startTime: '2026-11-25T15:00:00Z', endTime: '2026-11-25T15:30:00Z',
    })
    expect(found?.googleEventId).toBe('evt-1')
  })

  it('polls for a Meet link until it is ready', async () => {
    let reads = 0
    const tools = caller(() => {
      reads += 1
      return reads < 2 ? { id: 'evt-1' } : { id: 'evt-1', conferenceData: { videoEntryPoint: { uri: 'https://meet.google.com/abc' }, conferenceId: 'abc' } }
    })
    const result = await new GoogleCalendarMcp(tools).pollConferencing('primary', 'evt-1', 3, 0)
    expect(result).toMatchObject({ status: 'success', conferenceLink: 'https://meet.google.com/abc' })
    expect(reads).toBe(2)
  })

  it('treats a recorded event that was cancelled as gone', async () => {
    const calendar = new GoogleCalendarMcp(caller(() => ({ id: 'evt-1', status: 'cancelled' })))
    await expect(calendar.existingWrite('primary', 'evt-1', false)).resolves.toBeNull()
    const live = new GoogleCalendarMcp(caller(() => ({ id: 'evt-1', status: 'confirmed', htmlLink: 'x' })))
    await expect(live.existingWrite('primary', 'evt-1', false)).resolves.toMatchObject({ googleEventId: 'evt-1' })
  })
})

describe('Google Calendar MCP mutations', () => {
  const payload = {
    title: 'Office hours', startTime: '2026-12-11T15:00:00Z', endTime: '2026-12-11T16:00:00Z',
    timezone: 'America/New_York', allDay: false, attendees: ['keep@example.com', 'new@example.com'],
  }

  it('patches the selected event with attendee deltas and the existing time-zone format', async () => {
    const tools = caller((name) => name === 'get_event' ? {
      id: 'evt', attendees: [
        { email: 'KEEP@example.com' }, { email: 'gone@example.com' },
        { email: 'owner@example.com', organizer: true },
      ],
    } : { event: { id: 'evt', htmlLink: 'https://calendar.google.com/' } })
    await expect(new GoogleCalendarMcp(tools).updateEvent('primary', 'evt', payload))
      .resolves.toMatchObject({ googleEventId: 'evt', htmlLink: 'https://calendar.google.com/' })
    expect(tools.callTool).toHaveBeenLastCalledWith('update_event', {
      calendarId: 'primary', eventId: 'evt', summary: 'Office hours', allDay: false,
      startTime: '2026-12-11T10:00:00', endTime: '2026-12-11T11:00:00', timeZone: 'America/New_York',
      addedAttendees: [{ email: 'new@example.com' }], removedAttendeeEmails: ['gone@example.com'],
      notificationLevel: 'ALL',
    })
  })

  it('refuses unsupported recurrence changes before making a partial update', async () => {
    const tools = caller(() => ({ id: 'evt', recurrence: ['RRULE:FREQ=WEEKLY'] }))
    await expect(new GoogleCalendarMcp(tools).updateEvent('primary', 'evt', { ...payload, recurrenceRule: 'FREQ=DAILY' }))
      .rejects.toThrow('GOOGLE_MCP_RECURRENCE_UNSUPPORTED')
    expect(tools.callTool.mock.calls.map(([name]) => name)).toEqual(['get_event'])
  })

  it('acknowledges cancellation only after the selected event is confirmed cancelled', async () => {
    const tools = caller(() => ({ event: { id: 'evt', status: 'cancelled' } }))
    await expect(new GoogleCalendarMcp(tools).deleteEvent('primary', 'evt')).resolves.toBeUndefined()
    expect(tools.callTool).toHaveBeenCalledWith('delete_event', {
      calendarId: 'primary', eventId: 'evt', notificationLevel: 'NONE',
    })
    const unconfirmed = caller(() => ({}))
    await expect(new GoogleCalendarMcp(unconfirmed).deleteEvent('primary', 'evt'))
      .rejects.toThrow('GOOGLE_MCP_DELETE_UNCONFIRMED')
  })
})
