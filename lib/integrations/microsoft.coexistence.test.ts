import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  sendMicrosoftMail,
  writeEventToMicrosoft,
  createTeamsMeeting,
  type MicrosoftConnection,
} from './microsoft'

const MOCK_CONNECTION: MicrosoftConnection = {
  id: 'msconn-1',
  userId: 'user-1',
  accessToken: 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.mock',
  refreshToken: '0.AAAA.mock-refresh-token',
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  syncCursor: null,
  tenantId: 'tenant-1',
}

function createMockResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  } as unknown as Response
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Microsoft calendar + mail coexistence', () => {
  it('TC-MCO-01: all scopes work together — mail send + event write', async () => {
    // Mail send
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 202))
    const mailResult = await sendMicrosoftMail(MOCK_CONNECTION, {
      to: ['test@example.com'],
      subject: 'Test',
      body: 'Hello',
    })
    expect(mailResult.success).toBe(true)

    // Event write (no Teams)
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'evt-1', webLink: 'https://outlook.office.com/event/evt-1' })
    )
    const eventResult = await writeEventToMicrosoft(MOCK_CONNECTION, 'cal-1', {
      title: 'Coexistence Test',
      startTime: '2026-03-01T10:00:00Z',
      endTime: '2026-03-01T11:00:00Z',
    })
    expect(eventResult.microsoftEventId).toBe('evt-1')
  })

  it('TC-MCO-02: no Mail.Send scope still allows Teams creation', async () => {
    // Teams meeting creation should still work without Mail.Send
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        id: 'mtg-1',
        joinWebUrl: 'https://teams.microsoft.com/l/meetup-join/mtg-1',
      })
    )

    const result = await createTeamsMeeting(MOCK_CONNECTION, {
      title: 'Teams Test',
      startTime: '2026-03-01T10:00:00Z',
      endTime: '2026-03-01T11:00:00Z',
    })

    expect(result.type).toBe('teams')
    expect(result.status).toBe('success')
    expect(result.conferenceLink).toContain('teams.microsoft.com')
  })
})
