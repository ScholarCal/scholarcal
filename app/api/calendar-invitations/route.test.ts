import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockRpc = vi.fn()
const mockFrom = vi.fn()
const mockAdminFrom = vi.fn()
const mockEnqueueNotification = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockGetUser }, rpc: mockRpc, from: mockFrom }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: mockAdminFrom }),
}))
vi.mock('@/lib/notifications/contactNotifications', () => ({
  enqueueContactNotification: (...args: unknown[]) => mockEnqueueNotification(...args),
}))

import { GET, POST } from './route'

const validBody = {
  sender_event_id: '11111111-1111-4111-8111-111111111111',
  connection_id: '22222222-2222-4222-8222-222222222222',
  kind: 'fixed',
  timezone: 'America/New_York',
  idempotency_key: 'calendar-invite-1',
}

function makePost(body: unknown) {
  return new Request('http://localhost/api/calendar-invitations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/calendar-invitations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_APP_URL = 'https://scholarcal.com'
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'sender-user', email: 'ada@example.com' } },
      error: null,
    })
    mockEnqueueNotification.mockResolvedValue(undefined)
  })

  it('requires authentication', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await POST(makePost(validBody))).status).toBe(401)
  })

  it('creates a fixed invitation through the participant-checked RPC', async () => {
    mockRpc.mockResolvedValue({
      data: [{ invitation_id: 'invitation-1', invitation_status: 'pending', invitation_kind: 'fixed' }],
      error: null,
    })
    const invitationQuery: any = {}
    invitationQuery.select = vi.fn(() => invitationQuery)
    invitationQuery.eq = vi.fn(() => invitationQuery)
    invitationQuery.maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'invitation-1',
        recipient_user_id: 'recipient-user',
        sender_name: 'Ada',
        event_title: 'Research sync',
        response_token: 'A'.repeat(32),
      },
      error: null,
    })
    const settingsQuery: any = {}
    settingsQuery.select = vi.fn(() => settingsQuery)
    settingsQuery.eq = vi.fn(() => settingsQuery)
    settingsQuery.maybeSingle = vi.fn().mockResolvedValue({
      data: {
        notify_in_app: true,
        notify_push: false,
        notify_email: true,
        notify_sms: false,
        phone_number: null,
        phone_verified_at: null,
        sms_opt_out_at: null,
      },
      error: null,
    })
    mockAdminFrom.mockImplementation((table: string) =>
      table === 'calendar_event_invitations' ? invitationQuery : settingsQuery)
    const response = await POST(makePost(validBody))
    expect(response.status).toBe(201)
    expect(mockRpc).toHaveBeenCalledWith('create_calendar_event_invitation', {
      p_sender_event_id: validBody.sender_event_id,
      p_contact_connection_id: validBody.connection_id,
      p_invitation_kind: 'fixed',
      p_timezone: 'America/New_York',
      p_message: null,
      p_duration_minutes: null,
      p_timeframe_start: null,
      p_timeframe_end: null,
      p_idempotency_key: 'calendar-invite-1',
    })
    expect(await response.json()).toEqual({
      invitation: { id: 'invitation-1', status: 'pending', kind: 'fixed' },
    })
    expect(mockEnqueueNotification).toHaveBeenCalledWith({
      type: 'calendar_invitation_received',
      target: { userId: 'recipient-user', entityId: 'invitation-1' },
      peerName: 'Ada',
      detail: 'Research sync',
      actionUrl: `https://scholarcal.com/i/${'A'.repeat(32)}`,
      recipient: {
        notify_in_app: true,
        notify_push: false,
        notify_email: true,
        notify_sms: false,
        phone_number: null,
        phone_verified_at: null,
        sms_opt_out_at: null,
      },
    })
  })

  it('rejects incomplete flexible requests before database access', async () => {
    const response = await POST(makePost({ ...validBody, kind: 'flexible' }))
    expect(response.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('does not translate an inactive participant connection into success', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Active connection required' } })
    const response = await POST(makePost(validBody))
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('42501')
  })
})

describe('GET /api/calendar-invitations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'recipient-user' } }, error: null })
  })

  it('lists incoming invitations without exposing internal users or agent DIDs', async () => {
    const row = {
      id: 'invitation-1',
      sender_user_id: 'sender-user',
      recipient_user_id: 'recipient-user',
      sender_name: 'Ada',
      sender_email: 'ada@example.com',
      recipient_name: 'Grace',
      recipient_email: 'grace@example.com',
      invitation_kind: 'fixed',
      status: 'pending',
      event_title: 'Research sync',
      event_description: null,
      event_location: null,
      event_color: null,
      proposed_start_time: '2026-08-21T13:00:00.000Z',
      proposed_end_time: '2026-08-21T14:00:00.000Z',
      all_day: false,
      timezone: 'America/New_York',
      duration_minutes: 60,
      timeframe_start: null,
      timeframe_end: null,
      message: null,
      created_at: '2026-07-15T12:00:00.000Z',
      responded_at: null,
      cancelled_at: null,
    }
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      or: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => Promise.resolve({ data: [row], error: null })),
    }
    const jobsChain = { select: vi.fn(() => jobsChain), in: vi.fn(() => Promise.resolve({ data: [], error: null })) }
    mockFrom.mockImplementation((table: string) => table === 'calendar_event_invitations' ? chain : jobsChain)

    const response = await GET(new Request('http://localhost/api/calendar-invitations'))
    expect(response.status).toBe(200)
    expect(chain.eq).toHaveBeenCalledWith('recipient_user_id', 'recipient-user')
    const body = await response.json()
    expect(body.invitations[0]).toMatchObject({
      direction: 'incoming',
      peer: { name: 'Ada', email: 'ada@example.com' },
      event: { title: 'Research sync' },
    })
    expect(JSON.stringify(body)).not.toContain('sender-user')
    expect(JSON.stringify(body)).not.toContain('recipient-user')
  })

  it('rejects invalid list filters before querying invitation data', async () => {
    const response = await GET(new Request('http://localhost/api/calendar-invitations?direction=strangers'))
    expect(response.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })
})
