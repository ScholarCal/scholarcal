import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: vi.fn() }))
vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent: vi.fn() }))
vi.mock('@/lib/scheduling/liveAvailability', () => ({ checkLiveAvailability: vi.fn() }))
vi.mock('@/lib/scheduling/providerDestinations', () => ({
  resolveCalendarDestinations: vi.fn(),
  createProviderReplicas: vi.fn(),
  propagateProviderReplicaMutation: vi.fn(),
}))
vi.mock('@/lib/scheduling/eventCommands', () => ({
  claimEventCommand: vi.fn(),
  failEventCommand: vi.fn(),
  findCompletedEventCommand: vi.fn(),
}))

import { POST } from './route'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { commitEvent } from '@/lib/scheduling/commitEvent'
import { checkLiveAvailability } from '@/lib/scheduling/liveAvailability'
import {
  createProviderReplicas,
  propagateProviderReplicaMutation,
  resolveCalendarDestinations,
} from '@/lib/scheduling/providerDestinations'
import { claimEventCommand, findCompletedEventCommand } from '@/lib/scheduling/eventCommands'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'
const COMMAND_ID = '33333333-3333-4333-8333-333333333333'
const RETRY_COMMAND_ID = '44444444-4444-4444-8444-444444444444'

const EXISTING_EVENT = {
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
  version: 4,
}

const CREATE_INTENT = {
  action: 'create',
  event: {
    title: 'SC day',
    date: '2026-08-21',
    start_time: '08:30',
    end_time: '16:30',
  },
}

function request(body: unknown) {
  return new Request('http://localhost/api/assistant/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function supabaseHarness(existing: typeof EXISTING_EVENT | null = null) {
  const calls: Array<{ table: string; action: string; payload?: any }> = []
  const from = vi.fn((table: string) => {
    let action = 'select'
    const chain: any = {
      select: vi.fn(() => { action = 'select'; return chain }),
      insert: vi.fn((payload: any) => {
        action = 'insert'
        calls.push({ table, action, payload })
        return chain
      }),
      upsert: vi.fn((payload: any) => {
        action = 'upsert'
        calls.push({ table, action, payload })
        return chain
      }),
      update: vi.fn((payload: any) => {
        action = 'update'
        calls.push({ table, action, payload })
        return chain
      }),
      delete: vi.fn(() => {
        action = 'delete'
        calls.push({ table, action })
        return chain
      }),
      eq: vi.fn(() => chain),
      neq: vi.fn(() => chain),
      in: vi.fn(() => chain),
      contains: vi.fn(() => chain),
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

function providerCalendar(provider: 'google' | 'microsoft', suffix = provider) {
  return {
    id: `${suffix}-calendar-row`,
    connectionId: `${suffix}-connection`,
    externalId: provider === 'google' ? 'primary' : 'calendar',
    name: provider === 'google' ? 'Google Calendar' : 'Outlook Calendar',
    provider,
    isPrimary: true,
    isWriteDefault: true,
  }
}

function providerOutcome(
  provider: 'google' | 'microsoft',
  state: 'synced' | 'pending_retry' | 'failed' = 'synced',
) {
  return {
    calendar_id: `${provider}-calendar-row`,
    calendar_name: provider === 'google' ? 'Google Calendar' : 'Outlook Calendar',
    provider,
    state,
    external_event_id: state === 'synced' ? `${provider}-event` : null,
    provider_link: state === 'synced' ? `https://${provider}.example/event` : null,
    warnings: [],
    error: state === 'synced' ? null : `${provider} temporarily unavailable`,
  }
}

describe('testing report confirmation acceptance cases', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(findCompletedEventCommand).mockResolvedValue(null)
    const { client } = supabaseHarness()
    vi.mocked(authenticateRequest).mockResolvedValue({
      user: { id: USER_ID },
      supabase: client,
    } as any)
    vi.mocked(checkLiveAvailability).mockResolvedValue({
      verified: true,
      available: true,
      checked_at: '2026-07-15T18:00:00.000Z',
      providers: [],
      conflicts: [],
    })
    vi.mocked(claimEventCommand).mockResolvedValue({
      state: 'claimed',
      commandId: COMMAND_ID,
      compatibilityMode: false,
    })
    vi.mocked(resolveCalendarDestinations).mockResolvedValue({
      calendars: [],
      mode: 'scholarcal_only',
      warnings: ['No default calendar is selected in Post to Calendars; the event was saved in ScholarCal only.'],
    })
    vi.mocked(createProviderReplicas).mockResolvedValue([])
    vi.mocked(propagateProviderReplicaMutation).mockResolvedValue([])
    vi.mocked(commitEvent).mockResolvedValue({
      success: true,
      eventId: EVENT_ID,
      event: {
        ...EXISTING_EVENT,
        title: 'SC day',
        all_day: false,
        start_time: '2026-08-21T13:30:00.000Z',
        end_time: '2026-08-21T21:30:00.000Z',
        version: 1,
      },
      auditError: null,
      reminderError: null,
      conferencing: {
        type: 'none',
        conferenceLink: null,
        conferenceId: null,
        conferenceHostLink: null,
        conferenceMetadata: {},
        status: 'success',
        error: null,
      },
    })
  })

  it('REPORT-DEST-01: an explicit Google + Microsoft request reports each actual provider outcome', async () => {
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      calendars: [providerCalendar('google'), providerCalendar('microsoft')],
      mode: 'explicit_providers',
      warnings: [],
    })
    vi.mocked(createProviderReplicas).mockResolvedValueOnce([
      providerOutcome('google', 'synced'),
      providerOutcome('microsoft', 'pending_retry'),
    ])

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        ...CREATE_INTENT,
        event: { ...CREATE_INTENT.event, target_providers: ['google', 'microsoft'] },
      },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.receipt).toMatchObject({
      operation_id: COMMAND_ID,
      event_id: EVENT_ID,
      state: 'partially_synced',
      destinations: [
        expect.objectContaining({ provider: 'google', state: 'synced', external_event_id: 'google-event' }),
        expect.objectContaining({ provider: 'microsoft', state: 'pending_retry', external_event_id: null }),
      ],
    })
    expect(createProviderReplicas).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      calendars: [expect.objectContaining({ provider: 'google' }), expect.objectContaining({ provider: 'microsoft' })],
    }))
    expect(body.assistant_message).toContain('Synced to Google Calendar')
    expect(body.assistant_message).toMatch(/Outlook Calendar \(Microsoft\).*pending retry/i)
    expect(body.receipt.warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/Outlook Calendar \(Microsoft\).*pending retry/i),
    ]))
  })

  it('REPORT-DEST-01B: a failed explicit provider write is visible in the receipt and assistant message', async () => {
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      calendars: [providerCalendar('google')],
      mode: 'explicit_providers',
      warnings: [],
    })
    vi.mocked(createProviderReplicas).mockResolvedValueOnce([
      providerOutcome('google', 'failed'),
    ])

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        ...CREATE_INTENT,
        event: { ...CREATE_INTENT.event, target_providers: ['google'] },
      },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.receipt).toMatchObject({
      state: 'partially_synced',
      destinations: [expect.objectContaining({ provider: 'google', state: 'failed' })],
    })
    expect(body.receipt.warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/Google Calendar \(Google\).*failed/i),
    ]))
    expect(body.assistant_message).toMatch(/Google Calendar \(Google\).*failed/i)
    expect(body.assistant_message).not.toMatch(/synced to Google Calendar/i)
  })

  it('REPORT-DEST-02: saved Google + Microsoft defaults appear in a fully synced receipt', async () => {
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      calendars: [providerCalendar('google'), providerCalendar('microsoft')],
      mode: 'saved_defaults',
      warnings: [],
    })
    vi.mocked(createProviderReplicas).mockResolvedValueOnce([
      providerOutcome('google'),
      providerOutcome('microsoft'),
    ])

    const response = await POST(request({ command_id: COMMAND_ID, intent: CREATE_INTENT }))
    const body = await response.json()

    expect(body.receipt.state).toBe('committed')
    expect(body.receipt.destinations.map((destination: any) => destination.provider)).toEqual(['google', 'microsoft'])
    expect(resolveCalendarDestinations).toHaveBeenCalledWith(expect.anything(), USER_ID, {
      calendarIds: [],
      providers: [],
    })
  })

  it('REPORT-DEST-03: no writable default is an explicit ScholarCal-only receipt, never a false provider claim', async () => {
    const response = await POST(request({ command_id: COMMAND_ID, intent: CREATE_INTENT }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.stage).toBe('confirmed')
    expect(body.message).toContain('Created "SC day" in ScholarCal')
    expect(body.receipt.destinations).toEqual([])
    expect(body.receipt.warnings).toContain(
      'No default calendar is selected in Post to Calendars; the event was saved in ScholarCal only.',
    )
    expect(body.message).not.toMatch(/(?:created|added|scheduled).+(?:Google|Outlook|Microsoft)/i)
  })

  it('REPORT-DEST-04: an unavailable explicit Google target cannot look fully synced or fall through', async () => {
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      calendars: [],
      mode: 'explicit_providers',
      warnings: ['No writable google calendar is connected.'],
      unsatisfiedDestinationCount: 1,
    })

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        ...CREATE_INTENT,
        event: { ...CREATE_INTENT.event, target_providers: ['google'] },
      },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.receipt).toMatchObject({
      state: 'partially_synced',
      destinations: [],
      unsatisfied_destinations: 1,
      warnings: ['No writable google calendar is connected.'],
    })
    expect(createProviderReplicas).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ calendars: [] }))
    expect(body.assistant_message).toContain('No writable google calendar is connected.')
    expect(body.message).not.toMatch(/synced.+Google/i)
  })

  it('REPORT-DEST-05: an existing-replica lookup failure cannot create a duplicate explicit replica', async () => {
    const { client } = supabaseHarness(EXISTING_EVENT)
    vi.mocked(authenticateRequest).mockResolvedValueOnce({
      user: { id: USER_ID },
      supabase: client,
    } as any)
    vi.mocked(propagateProviderReplicaMutation).mockRejectedValueOnce(
      new Error('Failed to load provider replicas: database unavailable'),
    )
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      calendars: [providerCalendar('google')],
      mode: 'explicit_providers',
      warnings: [],
      unsatisfiedDestinationCount: 0,
    })

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        action: 'update',
        event: {
          id: EVENT_ID,
          color: '#eab308',
          target_providers: ['google'],
        },
      },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(createProviderReplicas).not.toHaveBeenCalled()
    expect(body.receipt.state).toBe('partially_synced')
    expect(body.receipt.destinations).toEqual([])
    expect(body.receipt.warnings).toEqual(expect.arrayContaining([
      'Failed to load provider replicas: database unavailable',
      expect.stringMatching(/Google Calendar \(Google\).*No new external event was created to avoid a duplicate/i),
    ]))
    expect(body.assistant_message).toMatch(/Google Calendar \(Google\).*avoid a duplicate/i)
    expect(body.assistant_message).not.toMatch(/synced to Google Calendar/i)
  })

  it('REPORT-DEST-PROMPT-03: confirming the exact Google enrichment target performs the provider write', async () => {
    const { client } = supabaseHarness(EXISTING_EVENT)
    vi.mocked(authenticateRequest).mockResolvedValueOnce({
      user: { id: USER_ID },
      supabase: client,
    } as any)
    vi.mocked(commitEvent).mockResolvedValueOnce({
      success: true,
      eventId: EVENT_ID,
      event: { ...EXISTING_EVENT, version: 5 },
      auditError: null,
      reminderError: null,
      conferencing: {
        type: 'none', conferenceLink: null, conferenceId: null, conferenceHostLink: null,
        conferenceMetadata: {}, status: 'success', error: null,
      },
    })
    vi.mocked(propagateProviderReplicaMutation).mockResolvedValueOnce([])
    vi.mocked(resolveCalendarDestinations).mockResolvedValueOnce({
      calendars: [providerCalendar('google')],
      mode: 'explicit_providers',
      warnings: [],
      unsatisfiedDestinationCount: 0,
    })
    vi.mocked(createProviderReplicas).mockResolvedValueOnce([providerOutcome('google')])

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        action: 'update',
        event: {
          id: EVENT_ID,
          color: '#eab308',
          target_providers: ['google'],
        },
      },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(propagateProviderReplicaMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      operation: 'update',
      event: expect.objectContaining({ id: EVENT_ID }),
    }))
    expect(resolveCalendarDestinations).toHaveBeenCalledWith(expect.anything(), USER_ID, {
      calendarIds: [],
      providers: ['google'],
    })
    expect(createProviderReplicas).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      commandId: COMMAND_ID,
      color: '#eab308',
      calendars: [expect.objectContaining({ provider: 'google' })],
    }))
    expect(body.receipt).toMatchObject({
      state: 'committed',
      destinations: [expect.objectContaining({ provider: 'google', state: 'synced' })],
      unsatisfied_destinations: 0,
    })
  })

  it('REPORT-REM-02: a reminder persistence failure can never produce a fully committed receipt', async () => {
    vi.mocked(commitEvent).mockResolvedValueOnce({
      success: true,
      eventId: EVENT_ID,
      event: { ...EXISTING_EVENT, title: 'SC day', version: 1 },
      auditError: null,
      reminderError: 'notification queue unavailable',
      conferencing: {
        type: 'none', conferenceLink: null, conferenceId: null, conferenceHostLink: null,
        conferenceMetadata: {}, status: 'success', error: null,
      },
    })

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        ...CREATE_INTENT,
        event: { ...CREATE_INTENT.event, reminder_minutes: [30] },
      },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.receipt).toMatchObject({
      state: 'partially_synced',
      reminders: { requested: 1, state: 'failed' },
    })
    expect(body.message).toContain('Reminder scheduling failed')
  })

  it('REPORT-AVAIL-01: provider verification failure still commits when there is no actual conflict', async () => {
    vi.mocked(checkLiveAvailability).mockResolvedValueOnce({
      verified: false,
      available: false,
      checked_at: '2026-07-15T18:00:00.000Z',
      providers: [{
        provider: 'google',
        state: 'failed',
        checked_calendar_count: 1,
        checked_at: '2026-07-15T18:00:00.000Z',
        error: 'timeout',
      }],
      conflicts: [],
    })

    const response = await POST(request({ command_id: COMMAND_ID, intent: CREATE_INTENT }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.stage).toBe('confirmed')
    expect(body.receipt).toMatchObject({
      state: 'committed',
      availability_verification: 'overridden',
    })
    expect(claimEventCommand).toHaveBeenCalled()
    expect(commitEvent).toHaveBeenCalled()
    expect(createProviderReplicas).toHaveBeenCalled()
  })

  it('REPORT-AVAIL-02: a live conflict blocks before command claim and canonical write', async () => {
    vi.mocked(checkLiveAvailability).mockResolvedValueOnce({
      verified: true,
      available: false,
      checked_at: '2026-07-15T18:00:00.000Z',
      providers: [],
      conflicts: [{
        provider: 'microsoft',
        calendar_id: 'calendar',
        start: '2026-08-21T14:00:00.000Z',
        end: '2026-08-21T15:00:00.000Z',
      }],
    })

    const response = await POST(request({ command_id: COMMAND_ID, intent: CREATE_INTENT }))
    expect(response.status).toBe(409)
    expect(commitEvent).not.toHaveBeenCalled()
    expect(createProviderReplicas).not.toHaveBeenCalled()
  })

  it('REPORT-AVAIL-03: an explicit human override can proceed after verification is unavailable', async () => {
    vi.mocked(checkLiveAvailability).mockResolvedValueOnce({
      verified: false,
      available: false,
      checked_at: '2026-07-15T18:00:00.000Z',
      providers: [{
        provider: 'google',
        state: 'failed',
        checked_calendar_count: 1,
        checked_at: '2026-07-15T18:00:00.000Z',
        error: 'timeout',
      }],
      conflicts: [],
    })

    const response = await POST(request({
      command_id: COMMAND_ID,
      availability_override: true,
      intent: CREATE_INTENT,
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      commandId: COMMAND_ID,
      availabilityVerification: 'overridden',
    }))
    expect(body.receipt.availability_verification).toBe('overridden')
  })

  it('REPORT-IDEMPOTENCY-01: a completed command retry replays its receipt without another write', async () => {
    const completedReceipt = {
      operation_id: RETRY_COMMAND_ID,
      event_id: EVENT_ID,
      state: 'committed',
      destinations: [providerOutcome('google')],
    }
    vi.mocked(findCompletedEventCommand).mockResolvedValueOnce({
      state: 'replayed',
      commandId: RETRY_COMMAND_ID,
      eventId: EVENT_ID,
      status: 'committed',
      receipt: completedReceipt,
      compatibilityMode: false,
    })

    const response = await POST(request({ command_id: RETRY_COMMAND_ID, intent: CREATE_INTENT }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      stage: 'confirmed',
      idempotent: true,
      receipt: completedReceipt,
    })
    expect(body.message).toContain('no duplicate event was created')
    expect(checkLiveAvailability).not.toHaveBeenCalled()
    expect(claimEventCommand).not.toHaveBeenCalled()
    expect(commitEvent).not.toHaveBeenCalled()
    expect(createProviderReplicas).not.toHaveBeenCalled()
  })

  it('REPORT-CANCEL-01: cancellation invalidates reminder jobs and propagates to provider replicas', async () => {
    const { client, calls } = supabaseHarness(EXISTING_EVENT)
    vi.mocked(authenticateRequest).mockResolvedValueOnce({
      user: { id: USER_ID },
      supabase: client,
    } as any)
    vi.mocked(propagateProviderReplicaMutation).mockResolvedValueOnce([
      providerOutcome('google', 'synced'),
      providerOutcome('microsoft', 'synced'),
    ])

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: { action: 'cancel', event: { id: EVENT_ID, title: EXISTING_EVENT.title } },
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(calls).toContainEqual(expect.objectContaining({
      table: 'notification_queue',
      action: 'update',
      payload: expect.objectContaining({ status: 'canceled' }),
    }))
    expect(propagateProviderReplicaMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      userId: USER_ID,
      commandId: COMMAND_ID,
      operation: 'cancel',
      event: expect.objectContaining({ id: EVENT_ID, status: 'canceled' }),
    }))
    expect(body.receipt).toMatchObject({
      event_id: EVENT_ID,
      state: 'committed',
      reminders: { state: 'cancelled' },
      destinations: [
        expect.objectContaining({ provider: 'google', state: 'synced' }),
        expect.objectContaining({ provider: 'microsoft', state: 'synced' }),
      ],
    })
  })

  it('REPORT-ENRICH-02: confirmation passes an enrichment update through the existing ID', async () => {
    const { client } = supabaseHarness(EXISTING_EVENT)
    vi.mocked(authenticateRequest).mockResolvedValueOnce({
      user: { id: USER_ID },
      supabase: client,
    } as any)
    vi.mocked(commitEvent).mockResolvedValueOnce({
      success: true,
      eventId: EVENT_ID,
      event: { ...EXISTING_EVENT, version: 5 },
      auditError: null,
      reminderError: null,
      conferencing: {
        type: 'none', conferenceLink: null, conferenceId: null, conferenceHostLink: null,
        conferenceMetadata: {}, status: 'success', error: null,
      },
    })

    const response = await POST(request({
      command_id: COMMAND_ID,
      intent: {
        action: 'update',
        event: { id: EVENT_ID, color: '#ef4444', reminder_minutes: [30] },
      },
    }))

    expect(response.status).toBe(200)
    expect(commitEvent).toHaveBeenCalledTimes(1)
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      eventId: EVENT_ID,
      expectedVersion: 4,
      color: '#ef4444',
      reminder_schedule: [{ offset_minutes: 30 }],
    }))
    expect(propagateProviderReplicaMutation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      operation: 'update',
      event: expect.objectContaining({ id: EVENT_ID }),
    }))
  })
})
