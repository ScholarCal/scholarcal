import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMicrosoftDraft,
  sendMicrosoftMail,
  type MicrosoftConnection,
  type MicrosoftMailPayload,
} from './microsoft'

const MOCK_CONNECTION: MicrosoftConnection = {
  id: 'msconn-1',
  userId: 'user-1',
  accessToken: 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.mock',
  refreshToken: '0.AAAA.mock-refresh-token',
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  syncCursor: null,
  tenantId: '9da287a2-a1e0-4e9f-87be-0f6cfb4e7353',
}

const BASIC_PAYLOAD: MicrosoftMailPayload = {
  to: ['alice@example.com'],
  subject: 'Hello from SmartCalendar',
  body: 'This is a test email.',
}

function createMockResponse(data: unknown, status = 202): Response {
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

describe('sendMicrosoftMail', () => {
  it('TC-MM-01: success (202)', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 202))

    const result = await sendMicrosoftMail(MOCK_CONNECTION, BASIC_PAYLOAD)
    expect(result).toEqual({ success: true })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://graph.microsoft.com/v1.0/me/sendMail')
    expect(options.method).toBe('POST')
    expect(options.headers.Authorization).toBe(`Bearer ${MOCK_CONNECTION.accessToken}`)

    const body = JSON.parse(options.body)
    expect(body.message.subject).toBe('Hello from SmartCalendar')
    expect(body.message.toRecipients).toEqual([
      { emailAddress: { address: 'alice@example.com' } },
    ])
    expect(body.saveToSentItems).toBe(true)
  })

  it('TC-MM-02: 401 → throws MICROSOFT_AUTH_EXPIRED', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 401))
    await expect(sendMicrosoftMail(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('MICROSOFT_AUTH_EXPIRED')
  })

  it('TC-MM-03: 403 → throws MICROSOFT_PERMISSION_DENIED', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 403))
    await expect(sendMicrosoftMail(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('MICROSOFT_PERMISSION_DENIED')
  })

  it('TC-MM-04: with cc/bcc', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 202))

    await sendMicrosoftMail(MOCK_CONNECTION, {
      ...BASIC_PAYLOAD,
      cc: ['bob@example.com'],
      bcc: ['charlie@example.com'],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.message.ccRecipients).toEqual([
      { emailAddress: { address: 'bob@example.com' } },
    ])
    expect(body.message.bccRecipients).toEqual([
      { emailAddress: { address: 'charlie@example.com' } },
    ])
  })

  it('TC-MM-05: saveToSentItems=false', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 202))

    await sendMicrosoftMail(MOCK_CONNECTION, {
      ...BASIC_PAYLOAD,
      saveToSentItems: false,
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.saveToSentItems).toBe(false)
  })
})

describe('createMicrosoftDraft', () => {
  it('TC-MM-06: success — creates an Outlook draft instead of sending', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({ id: 'draft-123' }, 201))

    const result = await createMicrosoftDraft(MOCK_CONNECTION, BASIC_PAYLOAD)
    expect(result).toEqual({ draftId: 'draft-123' })

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://graph.microsoft.com/v1.0/me/messages')
    expect(options.method).toBe('POST')
    expect(options.headers.Authorization).toBe(`Bearer ${MOCK_CONNECTION.accessToken}`)

    const body = JSON.parse(options.body)
    expect(body.subject).toBe('Hello from SmartCalendar')
    expect(body.toRecipients).toEqual([
      { emailAddress: { address: 'alice@example.com' } },
    ])
    expect(body).not.toHaveProperty('message')
    expect(body).not.toHaveProperty('saveToSentItems')
  })

  it('TC-MM-07: 401 → throws MICROSOFT_AUTH_EXPIRED', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 401))
    await expect(createMicrosoftDraft(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('MICROSOFT_AUTH_EXPIRED')
  })
})
