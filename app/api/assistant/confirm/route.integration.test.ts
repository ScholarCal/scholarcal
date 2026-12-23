import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: vi.fn() }))
vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent: vi.fn() }))
vi.mock('@/lib/scheduling/liveAvailability', () => ({ checkLiveAvailability: vi.fn() }))
vi.mock('@/lib/scheduling/providerDestinations', () => ({
  resolveCalendarDestinations: vi.fn(),
  createProviderReplicas: vi.fn(),
  propagateProviderReplicaMutation: vi.fn(),
}))

import { authenticateRequest } from '@/lib/auth/requestAuth'
import { commitEvent } from '@/lib/scheduling/commitEvent'
import { checkLiveAvailability } from '@/lib/scheduling/liveAvailability'
import {
  resolveCalendarDestinations,
  createProviderReplicas,
  propagateProviderReplicaMutation,
} from '@/lib/scheduling/providerDestinations'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const COMMAND_ID = '33333333-3333-4333-8333-333333333333'
const EXISTING = {
  id: EVENT_ID,
  title: 'Registration Session',
  description: null,
  location: null,
  color: null,
  tags: [],
  reminder_schedule: [],
  start_time: '2026-07-23T05:00:00.000Z',
  end_time: '2026-07-24T05:00:00.000Z',
  status: 'confirmed',
  all_day: true,
  recurrence_rule: null,
  is_recurring: false,
  version: 1,
}

function request(body: unknown) {
  return new Request('http://localhost/api/assistant/confirm', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
}

function supabaseMock(existing: typeof EXISTING | null = null) {
  const calls: Array<{ table: string; action: string; payload?: unknown }> = []
  const from = vi.fn((table: string) => {
    let action = 'select'
    const chain: any = {
      select: vi.fn(() => { action = 'select'; return chain }),
      insert: vi.fn((payload) => { action = 'insert'; calls.push({ table, action, payload }); return chain }),
      upsert: vi.fn((payload) => { action = 'upsert'; calls.push({ table, action, payload }); return chain }),
      update: vi.fn((payload) => { action = 'update'; calls.push({ table, action, payload }); return chain }),
      delete: vi.fn(() => { action = 'delete'; calls.push({ table, action }); return chain }),
      eq: vi.fn(() => chain), contains: vi.fn(() => chain), in: vi.fn(() => chain), neq: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => {
        if (table === 'user_settings') return { data: { timezone: 'America/Jamaica' }, error: null }
        if (table === 'user_events') return { data: existing, error: existing ? null : { message: 'Event not found' } }
        return { data: null, error: null }
      }),
      single: vi.fn(async () => ({ data: null, error: null })),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({
        data: table === 'user_events' && action === 'select' ? [] : null,
        error: null,
      }).then(resolve),
    }
    return chain
  })
  return { client: { from } as any, calls }
}

const CREATE_INTENT = {
  action: 'create',
  event: { title: 'Deep Work', date: '2026-08-03', start_time: '14:00', end_time: '15:00' },
}

describe('assistant confirmation receipts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const { client } = supabaseMock()
    vi.mocked(authenticateRequest).mockResolvedValue({ user: { id: USER_ID }, supabase: client } as any)
    vi.mocked(checkLiveAvailability).mockResolvedValue({
      verified: true, available: true, checked_at: '2026-07-15T18:00:00Z', providers: [], conflicts: [],
    })
    vi.mocked(resolveCalendarDestinations).mockResolvedValue({
      calendars: [], mode: 'scholarcal_only',
      warnings: ['No default calendar is selected in Post to Calendars; the event was saved in ScholarCal only.'],
    })
    vi.mocked(createProviderReplicas).mockResolvedValue([])
    vi.mocked(propagateProviderReplicaMutation).mockResolvedValue([])
    vi.mocked(commitEvent).mockResolvedValue({
      success: true, eventId: EVENT_ID,
      event: { ...EXISTING, title: 'Deep Work', start_time: '2026-08-03T19:00:00.000Z', end_time: '2026-08-03T20:00:00.000Z' },
      auditError: null, reminderError: null,
      conferencing: { type: 'none', conferenceLink: null, conferenceId: null, conferenceHostLink: null, conferenceMetadata: {}, status: 'success', error: null },
    })
  })

  it('returns 401 without an authenticated user', async () => {
    vi.mocked(authenticateRequest).mockResolvedValueOnce(null)
    expect((await POST(request({ intent: CREATE_INTENT }))).status).toBe(401)
    expect(commitEvent).not.toHaveBeenCalled()
  })

  it('still commits when live provider availability cannot be verified and no conflict exists', async () => {
    vi.mocked(checkLiveAvailability).mockResolvedValueOnce({
      verified: false, available: false, checked_at: '2026-07-15T18:00:00Z', conflicts: [],
      providers: [{ provider: 'google', state: 'failed', checked_calendar_count: 1, checked_at: '2026-07-15T18:00:00Z', error: 'timeout' }],
    })
    const response = await POST(request({ intent: CREATE_INTENT, command_id: COMMAND_ID }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.stage).toBe('confirmed')
    expect(body.receipt).toMatchObject({
      state: 'committed',
      availability_verification: 'overridden',
    })
    expect(commitEvent).toHaveBeenCalled()
  })

  it('blocks a live provider conflict before the local write', async () => {
    vi.mocked(checkLiveAvailability).mockResolvedValueOnce({
      verified: true, available: false, checked_at: '2026-07-15T18:00:00Z', providers: [],
      conflicts: [{ provider: 'google', calendar_id: 'primary', start: '2026-08-03T19:30:00Z', end: '2026-08-03T20:30:00Z' }],
    })
    const response = await POST(request({ intent: CREATE_INTENT }))
    expect(response.status).toBe(409)
    expect(commitEvent).not.toHaveBeenCalled()
  })

  it('returns a truth-bound ScholarCal-only receipt when no default provider is selected', async () => {
    const response = await POST(request({ intent: CREATE_INTENT, command_id: COMMAND_ID }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.stage).toBe('confirmed')
    expect(body.receipt).toMatchObject({
      operation_id: COMMAND_ID, event_id: EVENT_ID, state: 'committed', availability_verification: 'verified',
    })
    expect(body.message).toContain('ScholarCal')
    expect(body.receipt.warnings[0]).toContain('Post to Calendars')
  })

  it('commits an inclusive multi-day trip through midnight after the final day', async () => {
    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        action: 'create',
        event: {
          title: 'Jamaica Trip',
          date: '2026-07-21',
          end_date: '2026-08-20',
          all_day: true,
        },
      },
    }))

    expect(response.status).toBe(200)
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      title: 'Jamaica Trip',
      all_day: true,
      start_time: '2026-07-21T05:00:00.000Z',
      end_time: '2026-08-21T05:00:00.000Z',
    }))
    expect(checkLiveAvailability).not.toHaveBeenCalled()
  })

  it('reports an explicitly selected Google destination from the provider outcome', async () => {
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      mode: 'explicit_providers', warnings: [],
      calendars: [{ id: 'google-row', connectionId: 'connection', externalId: 'primary', name: 'Google', provider: 'google', isPrimary: true, isWriteDefault: false }],
    })
    vi.mocked(createProviderReplicas).mockResolvedValueOnce([{
      calendar_id: 'google-row', calendar_name: 'Google', provider: 'google', state: 'synced',
      external_event_id: 'google-event', provider_link: 'https://calendar.google.com', warnings: [], error: null,
    }])
    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: { ...CREATE_INTENT, event: { ...CREATE_INTENT.event, target_providers: ['google'] } },
    }))
    const body = await response.json()
    expect(body.receipt.destinations).toHaveLength(1)
    expect(body.receipt.destinations[0]).toMatchObject({ provider: 'google', state: 'synced' })
  })

  it('normalizes a Teams meeting_link during confirmation and creates the Microsoft replica', async () => {
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      mode: 'explicit_providers', warnings: [], unsatisfiedDestinationCount: 0,
      calendars: [{ id: 'microsoft-row', connectionId: 'connection', externalId: 'calendar', name: 'Outlook', provider: 'microsoft', isPrimary: true, isWriteDefault: false }],
    })
    vi.mocked(createProviderReplicas).mockResolvedValueOnce([{
      calendar_id: 'microsoft-row', calendar_name: 'Outlook', provider: 'microsoft', state: 'synced',
      external_event_id: 'microsoft-event', provider_link: 'https://outlook.office.com', warnings: [], error: null,
      conferencing: {
        type: 'teams', conferenceLink: 'https://teams.microsoft.com/l/meetup/abc', conferenceId: 'abc',
        conferenceHostLink: null, conferenceMetadata: {}, status: 'success', error: null,
      },
    }])

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: { ...CREATE_INTENT, event: { ...CREATE_INTENT.event, meeting_link: 'teams' } },
    }))

    expect(response.status).toBe(200)
    expect(resolveCalendarDestinations).toHaveBeenCalledWith(expect.anything(), USER_ID, expect.objectContaining({
      providers: ['microsoft'],
    }))
    expect(createProviderReplicas).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      addMeet: false,
      addTeams: true,
    }))
  })

  it('rejects Zoom-in-progress before creating or changing an event', async () => {
    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: { ...CREATE_INTENT, event: { ...CREATE_INTENT.event, meeting_link: 'zoom' } },
    }))

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toMatchObject({
      stage: 'conferencing_unavailable',
      code: 'ZOOM_MEETING_CREATION_IN_PROGRESS',
    })
    expect(commitEvent).not.toHaveBeenCalled()
    expect(createProviderReplicas).not.toHaveBeenCalled()
  })

  it('updates reminder and color on the existing ID instead of creating a duplicate', async () => {
    const { client } = supabaseMock(EXISTING)
    vi.mocked(authenticateRequest).mockResolvedValueOnce({ user: { id: USER_ID }, supabase: client } as any)
    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: { action: 'update', event: { id: EVENT_ID, color: '#ef4444', reminder_minutes: [30] } },
    }))
    expect(response.status).toBe(200)
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      eventId: EVENT_ID, color: '#ef4444', reminder_schedule: [{ offset_minutes: 30 }],
    }))
    expect(propagateProviderReplicaMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ operation: 'update' }))
  })

  it('cancels the canonical event, reminders, and provider replicas together', async () => {
    const { client, calls } = supabaseMock(EXISTING)
    vi.mocked(authenticateRequest).mockResolvedValueOnce({ user: { id: USER_ID }, supabase: client } as any)
    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: { action: 'cancel', event: { id: EVENT_ID, title: EXISTING.title } },
    }))
    expect(response.status).toBe(200)
    expect(propagateProviderReplicaMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ operation: 'cancel' }))
    expect(calls.some((call) => call.table === 'notification_queue' && call.action === 'update')).toBe(true)
    expect((await response.json()).receipt.reminders.state).toBe('cancelled')
  })

  it('rejects an end-before-start create instead of guessing overnight intent', async () => {
    const response = await POST(request({
      intent: { action: 'create', event: { title: 'SC day', date: '2026-08-21', start_time: '08:30', end_time: '04:30' } },
    }))
    expect(response.status).toBe(400)
    expect((await response.json()).error).toContain('End time must be after start time')
    expect(commitEvent).not.toHaveBeenCalled()
  })

  // Reported 2026-12-22: moving an 11:30 PM to 12:30 AM event to a later day was
  // refused with the raw validation text "end_date must be on or after date",
  // because the event kept its old end day (AST-077).
  describe('moving an event that runs past midnight', () => {
    // 11:30 PM Dec 20 to 12:30 AM Dec 21 in America/Jamaica (UTC-5).
    const LATE = { ...EXISTING, title: 'Late call', all_day: false, start_time: '2026-12-21T04:30:00.000Z', end_time: '2026-12-21T05:30:00.000Z' }
    const DAY_LONG = { ...LATE, start_time: '2026-12-20T14:00:00.000Z', end_time: '2026-12-21T22:00:00.000Z' }
    const MORNING = { ...LATE, start_time: '2026-12-20T15:00:00.000Z', end_time: '2026-12-20T16:00:00.000Z' }
    const TRIP = { ...EXISTING, start_time: '2026-12-20T05:00:00.000Z', end_time: '2026-12-23T05:00:00.000Z' }

    async function move(existing: typeof EXISTING, event: Record<string, unknown>) {
      const { client } = supabaseMock(existing)
      vi.mocked(authenticateRequest).mockResolvedValueOnce({ user: { id: USER_ID }, supabase: client } as any)
      return POST(request({ command_id: COMMAND_ID, intent: { action: 'update', event: { id: EVENT_ID, ...event } } }))
    }

    it.each([
      ['later, with both clocks', LATE, { date: '2026-12-23', start_time: '23:30', end_time: '00:30' }, '2026-12-24T04:30:00.000Z', '2026-12-24T05:30:00.000Z'],
      ['later, with only the day', LATE, { date: '2026-12-23' }, '2026-12-24T04:30:00.000Z', '2026-12-24T05:30:00.000Z'],
      ['earlier, without growing', LATE, { date: '2026-12-15' }, '2026-12-16T04:30:00.000Z', '2026-12-16T05:30:00.000Z'],
      ['to an afternoon slot', LATE, { date: '2026-12-23', start_time: '15:00', end_time: '16:00' }, '2026-12-23T20:00:00.000Z', '2026-12-23T21:00:00.000Z'],
      ['with the end day repeated as the start day', LATE, { date: '2026-12-23', end_date: '2026-12-23', start_time: '23:30', end_time: '00:30' }, '2026-12-24T04:30:00.000Z', '2026-12-24T05:30:00.000Z'],
      ['by start time only, keeping its length', MORNING, { start_time: '23:30' }, '2026-12-21T04:30:00.000Z', '2026-12-21T05:30:00.000Z'],
      ['as a timed event longer than a day', DAY_LONG, { date: '2026-12-26' }, '2026-12-26T14:00:00.000Z', '2026-12-27T22:00:00.000Z'],
      ['as a three-day trip', TRIP, { date: '2026-12-27' }, '2026-12-27T05:00:00.000Z', '2026-12-30T05:00:00.000Z'],
    ])('moves it %s', async (_label, existing, event, start, end) => {
      const response = await move(existing, event)
      expect((await response.json()).error).toBeUndefined()
      expect(response.status).toBe(200)
      expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventId: EVENT_ID, start_time: start, end_time: end }))
    })

    it('leaves the times alone when only the title changes', async () => {
      expect((await move(LATE, { title: 'Renamed' })).status).toBe(200)
      expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ start_time: LATE.start_time, end_time: LATE.end_time }))
    })

    it('still refuses an end day before the start day, in a readable sentence', async () => {
      const response = await move(TRIP, { date: '2026-12-27', end_date: '2026-12-25' })
      expect(response.status).toBe(400)
      expect((await response.json()).error).toBe('end_date must be on or after date')
      expect(commitEvent).not.toHaveBeenCalled()
    })
  })
})
