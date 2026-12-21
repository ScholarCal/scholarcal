import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetMicrosoftConnection = vi.fn()
const mockEnsureFreshToken = vi.fn()
const mockWriteEventToMicrosoft = vi.fn()

vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: (...args: unknown[]) => mockGetMicrosoftConnection(...args),
  ensureFreshToken: (...args: unknown[]) => mockEnsureFreshToken(...args),
  writeEventToMicrosoft: (...args: unknown[]) => mockWriteEventToMicrosoft(...args),
}))

import { TeamsProvider } from './teamsProvider'

const supabase = { from: vi.fn() } as any
const CONNECTION = { id: 'ms-conn-1', access_token: 'tok' }
const INPUT = {
  title: 'Standup',
  start_time: '2026-07-15T15:00:00.000Z',
  end_time: '2026-07-15T15:30:00.000Z',
  description: null,
  location: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetMicrosoftConnection.mockResolvedValue(CONNECTION)
  mockEnsureFreshToken.mockResolvedValue(CONNECTION)
  mockWriteEventToMicrosoft.mockResolvedValue({
    microsoftEventId: 'ms-evt-1',
    conferencing: {
      type: 'teams',
      conferenceLink: 'https://teams.microsoft.com/l/meetup/abc',
      conferenceId: 'abc',
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'success',
      error: null,
    },
  })
})

describe('TeamsProvider', () => {
  const provider = new TeamsProvider(supabase, 'user-1')

  it('TC-TP-01: exposes type teams', () => {
    expect(provider.type).toBe('teams')
  })

  it('TC-TP-02: not connected → failed result, never throws', async () => {
    mockGetMicrosoftConnection.mockResolvedValue(null)

    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).toBe('Microsoft 365 not connected')
    expect(result.externalEventId).toBeNull()
    expect(mockWriteEventToMicrosoft).not.toHaveBeenCalled()
  })

  it('TC-TP-03: token refresh failure → failed result, no write', async () => {
    mockEnsureFreshToken.mockRejectedValue(new Error('ms refresh boom'))

    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).toBe('ms refresh boom')
    expect(mockWriteEventToMicrosoft).not.toHaveBeenCalled()
  })

  it('TC-TP-04: successful write returns the conferencing and event id', async () => {
    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('success')
    expect(result.externalEventId).toBe('ms-evt-1')
    expect(mockWriteEventToMicrosoft).toHaveBeenCalledWith(
      CONNECTION,
      'primary',
      expect.objectContaining({ addTeams: true, title: 'Standup' }),
    )
  })

  it('TC-TP-05: write failure → failed result, never throws', async () => {
    mockWriteEventToMicrosoft.mockRejectedValue(new Error('graph down'))

    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).toBe('graph down')
  })
})
