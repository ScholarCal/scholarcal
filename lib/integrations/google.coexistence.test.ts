import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  sendGmail,
  writeEventToGoogle,
  type GoogleConnection,
} from './google'

const MOCK_CONNECTION: GoogleConnection = {
  id: 'conn-1',
  userId: 'user-1',
  accessToken: 'ya29.mock',
  refreshToken: '1//mock',
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  syncCursor: null,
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

describe('Google calendar + gmail coexistence', () => {
  it('TC-GCO-01: calendar write still works with same connection', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'evt-1', htmlLink: 'https://calendar.google.com/event?eid=evt-1' })
    )

    const result = await writeEventToGoogle(MOCK_CONNECTION, 'primary', {
      title: 'Coexistence Test',
      startTime: '2026-03-01T10:00:00Z',
      endTime: '2026-03-01T11:00:00Z',
    })

    expect(result.googleEventId).toBe('evt-1')
    const [url] = fetchMock.mock.calls[0]
    expect(url).toContain('googleapis.com/calendar/v3')
  })

  it('TC-GCO-02: gmail send works alongside calendar', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'msg-1', threadId: 'thread-1' })
    )

    const result = await sendGmail(MOCK_CONNECTION, {
      to: ['test@example.com'],
      subject: 'Test',
      body: 'Hello',
    })

    expect(result.messageId).toBe('msg-1')
    const [url] = fetchMock.mock.calls[0]
    expect(url).toContain('gmail.googleapis.com')
  })

  it('TC-GCO-03: calendar-only connection gets 403 on gmail (scope missing)', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 403))

    await expect(
      sendGmail(MOCK_CONNECTION, {
        to: ['test@example.com'],
        subject: 'Test',
        body: 'Hello',
      })
    ).rejects.toThrow('GOOGLE_MAIL_SCOPE_MISSING')
  })
})
