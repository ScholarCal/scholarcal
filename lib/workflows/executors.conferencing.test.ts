import { beforeEach, describe, expect, it, vi } from 'vitest'

const commitEvent = vi.hoisted(() => vi.fn())

vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent }))

import { executeAddConferencing } from './executors'

const priorResults = new Map<number, Record<string, unknown>>([[
  0,
  {
    eventId: 'event-1',
    event: {
      id: 'event-1', title: 'Project sync',
      start_time: '2026-07-20T14:00:00.000Z', end_time: '2026-07-20T14:30:00.000Z',
    },
  },
]])

const storedEvent = {
  id: 'event-1',
  title: 'Project sync',
  description: 'Preserve the agenda',
  location: 'Library 204',
  color: '#3b82f6',
  tags: ['project'],
  reminder_schedule: [{ offset_minutes: 30 }],
  start_time: '2026-07-20T14:00:00.000Z',
  end_time: '2026-07-20T14:30:00.000Z',
  all_day: false,
  recurrence_rule: 'FREQ=WEEKLY;COUNT=3',
  version: 4,
}

function supabaseWithStoredEvent() {
  const chain: any = {}
  chain.select = vi.fn(() => chain)
  chain.eq = vi.fn(() => chain)
  chain.maybeSingle = vi.fn().mockResolvedValue({ data: storedEvent, error: null })
  return { from: vi.fn(() => chain) } as never
}

describe('workflow conferencing executor', () => {
  beforeEach(() => vi.clearAllMocks())

  it('fails closed while Zoom meeting creation is in progress', async () => {
    const result = await executeAddConferencing({} as never, 'user-1', { type: 'zoom' }, priorResults)

    expect(result).toMatchObject({ status: 'failed', error: expect.stringContaining('still in progress') })
    expect(commitEvent).not.toHaveBeenCalled()
  })

  it('does not report a provider-level Meet failure as completed', async () => {
    commitEvent.mockResolvedValue({
      success: true,
      eventId: 'event-1',
      event: priorResults.get(0)!.event,
      auditError: null,
      reminderError: null,
      conferencing: {
        type: 'meet', conferenceLink: null, conferenceId: null, conferenceHostLink: null,
        conferenceMetadata: {}, status: 'failed', error: 'Google Calendar not connected',
      },
    })

    const result = await executeAddConferencing(supabaseWithStoredEvent(), 'user-1', { type: 'meet' }, priorResults)

    expect(result).toEqual({ status: 'failed', error: 'Google Calendar not connected' })
  })

  it('completes only when Teams returns a usable provider result', async () => {
    commitEvent.mockResolvedValue({
      success: true,
      eventId: 'event-1',
      event: priorResults.get(0)!.event,
      auditError: null,
      reminderError: null,
      conferencing: {
        type: 'teams', conferenceLink: 'https://teams.microsoft.com/l/meetup/abc',
        conferenceId: 'abc', conferenceHostLink: null, conferenceMetadata: {},
        status: 'success', error: null,
      },
    })

    const result = await executeAddConferencing(supabaseWithStoredEvent(), 'user-1', { type: 'teams' }, priorResults)

    expect(result).toMatchObject({
      status: 'completed',
      result: { eventId: 'event-1', conferencing: { type: 'teams', status: 'success' } },
    })
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      eventId: 'event-1',
      expectedVersion: 4,
      description: 'Preserve the agenda',
      location: 'Library 204',
      color: '#3b82f6',
      tags: ['project'],
      reminder_schedule: [{ offset_minutes: 30 }],
      all_day: false,
      recurrence_rule: 'FREQ=WEEKLY;COUNT=3',
      addMeet: false,
      addTeams: true,
    }))
  })
})
