import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createGmailDraft,
  sendGmail,
  sendGmailOnce,
  buildMimeMessage,
  base64urlEncode,
  type GoogleConnection,
  type GmailSendPayload,
} from './google'

const MOCK_CONNECTION: GoogleConnection = {
  id: 'conn-1',
  userId: 'user-1',
  accessToken: 'ya29.mock-access-token',
  refreshToken: '1//mock-refresh-token',
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  syncCursor: null,
}

const BASIC_PAYLOAD: GmailSendPayload = {
  to: ['alice@example.com'],
  subject: 'Hello',
  body: 'This is a test email.',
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

describe('sendGmail', () => {
  it('TC-GM-01: success — correct URL, Bearer header, base64url body', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'msg-123', threadId: 'thread-456' })
    )

    const result = await sendGmail(MOCK_CONNECTION, BASIC_PAYLOAD)

    expect(result).toEqual({ messageId: 'msg-123', threadId: 'thread-456' })
    expect(fetchMock).toHaveBeenCalledOnce()

    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
    expect(options.method).toBe('POST')
    expect(options.headers.Authorization).toBe(`Bearer ${MOCK_CONNECTION.accessToken}`)

    const body = JSON.parse(options.body)
    expect(body.raw).toBeDefined()
    // raw should be URL-safe base64 (no +, /, =)
    expect(body.raw).not.toMatch(/[+/=]/)
  })

  it('TC-GM-02: 401 → throws GOOGLE_AUTH_EXPIRED', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 401))
    await expect(sendGmail(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('GOOGLE_AUTH_EXPIRED')
  })

  it('TC-GM-03: 403 → throws GOOGLE_MAIL_SCOPE_MISSING', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 403))
    await expect(sendGmail(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('GOOGLE_MAIL_SCOPE_MISSING')
  })
})

describe('sendGmailOnce', () => {
  it('TC-GM-03a: never retries an uncertain campaign delivery', async () => {
    fetchMock.mockRejectedValueOnce(new Error('socket timeout'))
    await expect(sendGmailOnce(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('socket timeout')
    expect(fetchMock).toHaveBeenCalledOnce()
  })
})

describe('createGmailDraft', () => {
  it('TC-GM-08: success — creates a Gmail draft instead of sending', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'draft-123', message: { id: 'msg-123', threadId: 'thread-456' } })
    )

    const result = await createGmailDraft(MOCK_CONNECTION, BASIC_PAYLOAD)

    expect(result).toEqual({ draftId: 'draft-123', messageId: 'msg-123', threadId: 'thread-456' })
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/drafts')
    expect(options.method).toBe('POST')
    expect(options.headers.Authorization).toBe(`Bearer ${MOCK_CONNECTION.accessToken}`)

    const body = JSON.parse(options.body)
    expect(body.message.raw).toBeDefined()
    expect(body.message.raw).not.toMatch(/[+/=]/)
  })

  it('TC-GM-09: 401 → throws GOOGLE_AUTH_EXPIRED', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 401))
    await expect(createGmailDraft(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('GOOGLE_AUTH_EXPIRED')
  })

  it('TC-GM-10: 403 → throws GOOGLE_MAIL_SCOPE_MISSING', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, 403))
    await expect(createGmailDraft(MOCK_CONNECTION, BASIC_PAYLOAD)).rejects.toThrow('GOOGLE_MAIL_SCOPE_MISSING')
  })
})

describe('buildMimeMessage', () => {
  it('TC-GM-04: plain text message', () => {
    const mime = buildMimeMessage(BASIC_PAYLOAD)
    expect(mime).toContain('To: alice@example.com')
    expect(mime).toContain('Subject: Hello')
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"')
    expect(mime).toContain('This is a test email.')
    expect(mime).not.toContain('multipart/alternative')
  })

  it('TC-GM-04a: declares raw Unicode bodies as 8bit', () => {
    const mime = buildMimeMessage({ ...BASIC_PAYLOAD, body: 'Thanks — you’re early.' })
    expect(mime).toContain('Content-Transfer-Encoding: 8bit')
    expect(mime).toContain('Thanks — you’re early.')
    expect(mime).not.toContain('Content-Transfer-Encoding: quoted-printable')
  })

  it('TC-GM-05: with HTML → multipart/alternative', () => {
    const mime = buildMimeMessage({
      ...BASIC_PAYLOAD,
      bodyHtml: '<p>This is a <b>test</b> email.</p>',
    })
    expect(mime).toContain('multipart/alternative')
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"')
    expect(mime).toContain('Content-Type: text/html; charset="UTF-8"')
    expect(mime).toContain('<p>This is a <b>test</b> email.</p>')
  })

  it('TC-GM-06: with cc/bcc', () => {
    const mime = buildMimeMessage({
      ...BASIC_PAYLOAD,
      cc: ['bob@example.com'],
      bcc: ['charlie@example.com'],
    })
    expect(mime).toContain('Cc: bob@example.com')
    expect(mime).toContain('Bcc: charlie@example.com')
  })

  it('TC-GM-06a: includes a safe delivery header', () => {
    const mime = buildMimeMessage({
      ...BASIC_PAYLOAD,
      headers: { 'List-Unsubscribe': '<https://scholarcal.com/api/campaigns/unsubscribe?token=opaque>' },
    })
    expect(mime).toContain('List-Unsubscribe: <https://scholarcal.com/api/campaigns/unsubscribe?token=opaque>')
  })

  it('TC-GM-06aa: rejects newline header injection', () => {
    expect(() => buildMimeMessage({
      ...BASIC_PAYLOAD,
      headers: { 'List-Unsubscribe': 'safe\r\nBcc: attacker@example.com' },
    })).toThrow('Invalid Gmail message header')
  })

  it('TC-GM-06b: with an attachment → multipart/mixed with base64 part', () => {
    const contentBase64 = Buffer.from('%PDF-1.4 resume bytes').toString('base64')
    const mime = buildMimeMessage({
      ...BASIC_PAYLOAD,
      attachments: [{ filename: 'resume.pdf', mimeType: 'application/pdf', contentBase64 }],
    })
    expect(mime).toContain('multipart/mixed')
    expect(mime).toContain('Content-Type: application/pdf; name="resume.pdf"')
    expect(mime).toContain('Content-Disposition: attachment; filename="resume.pdf"')
    expect(mime).toContain('Content-Transfer-Encoding: base64')
    expect(mime).toContain(contentBase64)
    // the plain-text body is still present
    expect(mime).toContain('This is a test email.')
  })
})

describe('base64urlEncode', () => {
  it('TC-GM-07: no +, /, = characters', () => {
    // Test with input that would produce +, /, = in standard base64
    const inputs = [
      'Hello World! This is a test with special chars: <>&"\'',
      'A'.repeat(100),
      'binary-like: \x00\x01\x02\xff',
    ]
    for (const input of inputs) {
      const encoded = base64urlEncode(input)
      expect(encoded).not.toMatch(/[+/=]/)
    }
  })
})
