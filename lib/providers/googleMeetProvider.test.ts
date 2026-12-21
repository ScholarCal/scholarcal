import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetGoogleConnection = vi.fn()
const mockEnsureFreshToken = vi.fn()
const mockWriteEventToGoogle = vi.fn()
const mockPollMeetStatus = vi.fn()

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: (...args: unknown[]) => mockGetGoogleConnection(...args),
  ensureFreshToken: (...args: unknown[]) => mockEnsureFreshToken(...args),
  writeEventToGoogle: (...args: unknown[]) => mockWriteEventToGoogle(...args),
  pollMeetStatus: (...args: unknown[]) => mockPollMeetStatus(...args),
}))

import { GoogleMeetProvider } from './googleMeetProvider'

const supabase = { from: vi.fn() } as any
const CONNECTION = { id: 'conn-1', access_token: 'tok' }
const INPUT = {
  title: 'Standup',
  start_time: '2026-07-15T15:00:00.000Z',
  end_time: '2026-07-15T15:30:00.000Z',
  description: null,
  location: null,
}

function successConferencing() {
  return {
    type: 'meet',
    conferenceLink: 'https://meet.google.com/abc',
    conferenceId: 'abc',
    conferenceHostLink: null,
    conferenceMetadata: {},
    status: 'success',
    error: null,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetGoogleConnection.mockResolvedValue(CONNECTION)
  mockEnsureFreshToken.mockResolvedValue(CONNECTION)
  mockWriteEventToGoogle.mockResolvedValue({
    googleEventId: 'g-evt-1',
    conferencing: successConferencing(),
  })
})

describe('GoogleMeetProvider', () => {
  const provider = new GoogleMeetProvider(supabase, 'user-1')

  it('TC-GMP-01: exposes type meet', () => {
    expect(provider.type).toBe('meet')
  })

  it('TC-GMP-02: not connected → failed result, never throws', async () => {
    mockGetGoogleConnection.mockResolvedValue(null)

    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).toBe('Google Calendar not connected')
    expect(result.externalEventId).toBeNull()
    expect(mockWriteEventToGoogle).not.toHaveBeenCalled()
  })

  it('TC-GMP-03: token refresh failure → failed result, no write', async () => {
    mockEnsureFreshToken.mockRejectedValue(new Error('refresh boom'))

    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).toBe('refresh boom')
    expect(mockWriteEventToGoogle).not.toHaveBeenCalled()
  })

  it('TC-GMP-04: successful write returns the conferencing and event id', async () => {
    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('success')
    expect(result.conferencing.conferenceLink).toBe('https://meet.google.com/abc')
    expect(result.externalEventId).toBe('g-evt-1')
    expect(mockPollMeetStatus).not.toHaveBeenCalled()
    expect(mockGetGoogleConnection).toHaveBeenCalledWith(supabase, 'user-1')
  })

  it('TC-GMP-05: pending Meet link is polled', async () => {
    mockWriteEventToGoogle.mockResolvedValue({
      googleEventId: 'g-evt-1',
      conferencing: { ...successConferencing(), status: 'pending' },
    })
    mockPollMeetStatus.mockResolvedValue(successConferencing())

    const result = await provider.createMeeting(INPUT)

    expect(mockPollMeetStatus).toHaveBeenCalledWith(CONNECTION, 'primary', 'g-evt-1', 3, 800)
    expect(result.conferencing.status).toBe('success')
  })

  it('TC-GMP-06: write failure → failed result, never throws', async () => {
    mockWriteEventToGoogle.mockRejectedValue(new Error('api down'))

    const result = await provider.createMeeting(INPUT)

    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).toBe('api down')
    expect(result.externalEventId).toBeNull()
  })

  it('TC-GMP-07: honors a custom calendar id', async () => {
    await provider.createMeeting({ ...INPUT, calendarId: 'work-cal' })

    expect(mockWriteEventToGoogle).toHaveBeenCalledWith(
      CONNECTION,
      'work-cal',
      expect.objectContaining({ addMeet: true, title: 'Standup' }),
    )
  })
})
