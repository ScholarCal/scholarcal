import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  getGoogle: vi.fn(),
  freshGoogle: vi.fn(),
  writeGoogle: vi.fn(),
  getMicrosoft: vi.fn(),
  freshMicrosoft: vi.fn(),
  writeMicrosoft: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: mocks.authenticate }))
vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: mocks.getGoogle,
  ensureFreshToken: mocks.freshGoogle,
  writeEventToGoogle: mocks.writeGoogle,
}))
vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: mocks.getMicrosoft,
  ensureFreshToken: mocks.freshMicrosoft,
  writeEventToMicrosoft: mocks.writeMicrosoft,
}))
vi.mock('@/lib/integrations/zoom', () => ({ ensureFreshZoomToken: vi.fn() }))

import { POST } from './route'

const input = {
  title: 'Project review',
  start_time: '2026-07-20T14:00:00.000Z',
  end_time: '2026-07-20T14:30:00.000Z',
  timezone: 'America/New_York',
  provider: 'google',
  recipients: ['guest@example.com'],
  connection_ids: ['11111111-1111-4111-8111-111111111111'],
  idempotency_key: '22222222-2222-4222-8222-222222222222',
}

function request(body: unknown = input) {
  return new Request('https://scholarcal.com/api/meetings/schedule', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}

describe('POST /api/meetings/schedule', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const maybeSingle = vi.fn().mockResolvedValue({ data: { external_id: 'primary' }, error: null })
    const rpc = vi.fn().mockResolvedValue({ error: null })
    const single = vi.fn().mockResolvedValue({ data: { id: 'event-1', ...input, conference_link: 'https://meet.google.com/abc' }, error: null })
    const db = { from: vi.fn((table: string) => table === 'external_calendars'
      ? { select: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => ({ order: vi.fn(() => ({ limit: vi.fn(() => ({ maybeSingle })) })) })) })) })) }
      : { insert: vi.fn(() => ({ select: vi.fn(() => ({ single })) })) }), rpc }
    mocks.authenticate.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    mocks.getGoogle.mockResolvedValue({ id: 'google-1' })
    mocks.freshGoogle.mockImplementation(async (_db, connection) => connection)
    mocks.writeGoogle.mockResolvedValue({
      conferencing: { conferenceLink: 'https://meet.google.com/abc', conferenceId: 'abc', error: null },
    })
    mocks.getMicrosoft.mockResolvedValue({ id: 'microsoft-1' })
    mocks.freshMicrosoft.mockImplementation(async (_db, connection) => connection)
    mocks.writeMicrosoft.mockResolvedValue({
      conferencing: {
        conferenceLink: 'https://teams.microsoft.com/l/meetup-join/abc',
        conferenceId: 'teams-abc',
        error: null,
      },
    })
  })

  it('creates a provider invitation and a ScholarCal invitation', async () => {
    const response = await POST(request())
    expect(response.status).toBe(201)
    expect(mocks.writeGoogle).toHaveBeenCalledWith(expect.anything(), 'primary', expect.objectContaining({
      attendees: ['guest@example.com'], addMeet: true,
    }))
    await expect(response.json()).resolves.toMatchObject({ conference: { type: 'meet', link: 'https://meet.google.com/abc' } })
  })

  it('rejects an invalid time range before creating a provider meeting', async () => {
    const response = await POST(request({ ...input, end_time: input.start_time }))
    expect(response.status).toBe(400)
    expect(mocks.writeGoogle).not.toHaveBeenCalled()
  })

  it('refreshes an early-rejected Google token and retries the same invitation once', async () => {
    mocks.writeGoogle.mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))
    const response = await POST(request())
    expect(response.status).toBe(201)
    expect(mocks.freshGoogle).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tokenExpiresAt: null }))
    expect(mocks.writeGoogle).toHaveBeenCalledTimes(2)
    expect(mocks.writeGoogle.mock.calls[0][2]).toEqual(mocks.writeGoogle.mock.calls[1][2])
    expect(mocks.writeGoogle.mock.calls[1][2].idempotencyKey).toBe(input.idempotency_key)
  })

  it('does not retry an ambiguous provider write failure', async () => {
    mocks.writeGoogle.mockRejectedValueOnce(new Error('GOOGLE_API_ERROR:503'))
    const response = await POST(request())
    expect(response.status).toBe(502)
    expect(mocks.writeGoogle).toHaveBeenCalledTimes(1)
  })

  it('bounds retries when Google rejects the refreshed token too', async () => {
    mocks.writeGoogle.mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))
      .mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))
    const response = await POST(request())
    expect(response.status).toBe(502)
    expect(mocks.writeGoogle).toHaveBeenCalledTimes(2)
  })

  it('creates a Microsoft Teams meeting through the connected calendar', async () => {
    const response = await POST(request({ ...input, provider: 'microsoft' }))

    expect(response.status).toBe(201)
    expect(mocks.writeMicrosoft).toHaveBeenCalledWith(expect.anything(), 'primary', expect.objectContaining({
      attendees: ['guest@example.com'], addTeams: true,
    }))
    await expect(response.json()).resolves.toMatchObject({
      conference: {
        type: 'teams',
        link: 'https://teams.microsoft.com/l/meetup-join/abc',
      },
    })
  })
})
