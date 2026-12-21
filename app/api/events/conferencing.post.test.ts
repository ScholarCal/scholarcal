import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  zoom: vi.fn(),
  persist: vi.fn(),
  resolveDestinations: vi.fn(),
  createReplicas: vi.fn(),
  checkAvailability: vi.fn(),
  claimCommand: vi.fn(),
}))

vi.mock('@/lib/providers/zoomConferencing', () => ({
  ZoomConferencingProvider: class { createMeeting = mocks.zoom },
}))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: mocks.authenticate }))
vi.mock('@/lib/scheduling/providerDestinations', () => ({
  resolveCalendarDestinations: mocks.resolveDestinations,
  createProviderReplicas: mocks.createReplicas,
  propagateProviderReplicaMutation: vi.fn(),
}))
vi.mock('@/lib/scheduling/liveAvailability', () => ({ checkLiveAvailability: mocks.checkAvailability }))
vi.mock('@/lib/scheduling/eventCommands', () => ({
  claimEventCommand: mocks.claimCommand,
  failEventCommand: vi.fn(),
}))
vi.mock('@/lib/notifications/reminderQueue', () => ({
  normalizeReminderSchedule: vi.fn(() => []),
  syncEventReminderQueue: vi.fn(async () => undefined),
}))
vi.mock('@/lib/planning/studyTriggers', () => ({
  STUDY_TRIGGER_KEYWORDS: /$a/,
  autoPlanStudyBlocksForCalendarEvent: vi.fn(),
}))
vi.mock('@/lib/sharedCalendars/access', () => ({
  canWriteToSharedCalendar: vi.fn(),
  getAccessibleEventForUser: vi.fn(),
  listAccessibleSharedCalendars: vi.fn(),
}))

import { POST } from './route'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const EVENT_ID = '22222222-2222-4222-8222-222222222222'

function request(conferencing: 'meet' | 'teams') {
  return new Request('https://scholarcal.com/api/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Project sync',
      start_time: '2026-07-20T14:00:00.000Z',
      end_time: '2026-07-20T14:30:00.000Z',
      attendees: ['guest@example.com'],
      ...(conferencing === 'meet' ? { addMeet: true } : { addTeams: true }),
    }),
  })
}

function supabaseMock() {
  const event = {
    id: EVENT_ID,
    user_id: USER_ID,
    title: 'Project sync',
    start_time: '2026-07-20T14:00:00.000Z',
    end_time: '2026-07-20T14:30:00.000Z',
    status: 'scheduled',
    version: 1,
  }

  const from = vi.fn((table: string) => {
    if (table === 'user_settings') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: { timezone: 'America/New_York' } })) })),
        })),
      }
    }
    if (table === 'user_events') {
      const conflictQuery: any = {}
      conflictQuery.select = () => conflictQuery
      conflictQuery.single = async () => ({ data: event, error: null })
      conflictQuery.eq = vi.fn(() => conflictQuery)
      conflictQuery.in = vi.fn(() => conflictQuery)
      conflictQuery.lt = vi.fn(() => conflictQuery)
      conflictQuery.gt = vi.fn(async () => ({ data: [], error: null }))
      return {
        update: mocks.persist.mockReturnValue(conflictQuery),
        select: vi.fn(() => conflictQuery),
        insert: vi.fn(() => ({
          select: vi.fn(() => ({ single: vi.fn(async () => ({ data: event, error: null })) })),
        })),
      }
    }
    if (table === 'audit_events') return { insert: vi.fn(async () => ({ error: null })) }
    if (table === 'event_commands') return { upsert: vi.fn(async () => ({ error: null })) }
    return {}
  })

  return { from }
}

describe('POST /api/events conferencing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.authenticate.mockResolvedValue({ user: { id: USER_ID }, supabase: supabaseMock() })
    mocks.checkAvailability.mockResolvedValue({
      verified: true,
      available: true,
      checked_at: '2026-07-15T00:00:00.000Z',
      providers: [],
      conflicts: [],
    })
    mocks.claimCommand.mockResolvedValue({ state: 'claimed', compatibilityMode: true })
  })

  it.each([
    ['meet', 'google', 'addMeet'],
    ['teams', 'microsoft', 'addTeams'],
  ] as const)('creates a %s link through the required provider calendar', async (type, provider, flag) => {
    const calendar = {
      id: `${provider}-calendar`,
      connectionId: `${provider}-connection`,
      externalId: 'primary',
      name: `${provider} calendar`,
      provider,
      isPrimary: true,
      isWriteDefault: true,
    }
    mocks.resolveDestinations.mockResolvedValue({
      calendars: [calendar],
      warnings: [],
      mode: 'explicit_providers',
      unsatisfiedDestinationCount: 0,
    })
    mocks.createReplicas.mockResolvedValue([{
      calendar_id: calendar.id,
      calendar_name: calendar.name,
      provider,
      state: 'synced',
      external_event_id: 'provider-event',
      provider_link: 'https://calendar.example/event',
      warnings: [],
      error: null,
      conferencing: {
        type,
        conferenceLink: type === 'meet' ? 'https://meet.google.com/abc' : 'https://teams.microsoft.com/l/meetup-join/abc',
        conferenceId: 'conference-1',
        conferenceHostLink: null,
        conferenceMetadata: {},
        status: 'success',
        error: null,
      },
    }])

    const response = await POST(request(type))
    expect(response.status).toBe(200)
    expect(mocks.resolveDestinations).toHaveBeenCalledWith(expect.anything(), USER_ID, {
      calendarIds: [],
      providers: [provider],
    })
    expect(mocks.createReplicas).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      attendees: ['guest@example.com'],
      [flag]: true,
    }))
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      conferencing: { type, status: 'success' },
      data: { conference_type: type },
    })
  })

  it('TC-DEST-21: scholarcal_only skips saved-default replicas; without it an empty list still means defaults', async () => {
    mocks.resolveDestinations.mockResolvedValue({ calendars: [], warnings: [], mode: 'saved_defaults', unsatisfiedDestinationCount: 0 })
    mocks.createReplicas.mockResolvedValue([])
    const post = (extra: Record<string, unknown>) => POST(new Request('https://scholarcal.com/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Only here',
        start_time: '2026-07-20T14:00:00.000Z',
        end_time: '2026-07-20T14:30:00.000Z',
        target_calendar_ids: [],
        ...extra,
      }),
    }))

    expect((await post({ scholarcal_only: true })).status).toBe(200)
    expect(mocks.resolveDestinations).not.toHaveBeenCalled()

    expect((await post({})).status).toBe(200)
    expect(mocks.resolveDestinations).toHaveBeenCalledWith(expect.anything(), USER_ID, { calendarIds: [], providers: [] })
  })

  it('rejects requests for multiple video meeting providers', async () => {
    const response = await POST(new Request('https://scholarcal.com/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Ambiguous meeting',
        start_time: '2026-07-20T14:00:00.000Z',
        end_time: '2026-07-20T14:30:00.000Z',
        addMeet: true,
        addTeams: true,
      }),
    }))

    expect(response.status).toBe(400)
    expect(mocks.resolveDestinations).not.toHaveBeenCalled()
  })

  it('truthfully reports when a requested Meet link could not be created', async () => {
    mocks.resolveDestinations.mockResolvedValue({
      calendars: [],
      warnings: ['No writable google calendar is connected.'],
      mode: 'explicit_providers',
      unsatisfiedDestinationCount: 1,
    })
    mocks.createReplicas.mockResolvedValue([])

    const response = await POST(request('meet'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.conferencing).toMatchObject({ type: 'meet', status: 'failed' })
    expect(body.receipt.state).toBe('partially_synced')
    expect(body.message).toContain('saved without a meeting link')
  })

  it.each(['success', 'failed'])('Zoom %s keeps the event and attaches only the join link', async status => {
    const link = 'https://zoom.us/j/123'
    mocks.zoom.mockResolvedValue({ conferencing: {
      type: 'zoom', status, conferenceLink: status === 'success' ? link : null,
      conferenceId: '123', conferenceHostLink: 'sensitive', conferenceMetadata: { password: 'secret' },
    } })
    mocks.resolveDestinations.mockResolvedValue({
      calendars: [], warnings: [], mode: 'scholarcal_only', unsatisfiedDestinationCount: 0,
    })
    mocks.createReplicas.mockResolvedValue([])

    const response = await POST(new Request('https://scholarcal.com/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Zoom later',
        start_time: '2026-07-20T14:00:00.000Z',
        end_time: '2026-07-20T14:30:00.000Z',
        addZoom: true,
      }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(mocks.zoom).toHaveBeenCalledOnce()
    expect(body.conferencing).toMatchObject({ type: 'zoom', status })
    if (status === 'success') {
      expect(mocks.persist).toHaveBeenCalledWith(expect.objectContaining({ conference_link: link, conference_type: 'zoom' }))
      expect(body.data.conference_link).toBe(link)
      expect(JSON.stringify(body)).not.toMatch(/sensitive|secret/)
    } else expect(body.message).toContain('saved without a meeting link')
  })
})
