import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}))

const mockGetGoogleConnection = vi.fn()
const mockEnsureFreshGoogleToken = vi.fn()
const mockCreateGmailDraft = vi.fn()
const mockSendGmail = vi.fn()

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: (...args: unknown[]) => mockGetGoogleConnection(...args),
  ensureFreshToken: (...args: unknown[]) => mockEnsureFreshGoogleToken(...args),
  createGmailDraft: (...args: unknown[]) => mockCreateGmailDraft(...args),
  sendGmail: (...args: unknown[]) => mockSendGmail(...args),
}))

const mockGetMicrosoftConnection = vi.fn()
const mockEnsureFreshMsToken = vi.fn()
const mockCreateMicrosoftDraft = vi.fn()
const mockSendMicrosoftMail = vi.fn()

vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: (...args: unknown[]) => mockGetMicrosoftConnection(...args),
  ensureFreshToken: (...args: unknown[]) => mockEnsureFreshMsToken(...args),
  createMicrosoftDraft: (...args: unknown[]) => mockCreateMicrosoftDraft(...args),
  sendMicrosoftMail: (...args: unknown[]) => mockSendMicrosoftMail(...args),
}))

const { POST } = await import('./route')

function makeRequest(body: unknown): Request {
  return new Request('http://localhost:3001/api/mail/draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function setupAuth(userId = 'user-123') {
  mockGetUser.mockResolvedValue({
    data: {
      user: {
        id: userId,
        email: 'ethan@example.com',
        user_metadata: { full_name: 'Ethan' },
      },
    },
    error: null,
  })
}

function setupNoAuth() {
  mockGetUser.mockResolvedValue({ data: { user: null }, error: new Error('No session') })
}

function setupScopes(scopes: string[]) {
  mockFrom.mockReturnValue({
    select: () => ({
      eq: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: { scopes }, error: null }),
        }),
      }),
    }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/mail/draft', () => {
  it('TC-MD-01: success — Gmail draft does not send mail', async () => {
    setupAuth()
    const conn = { id: 'c1', userId: 'user-123', accessToken: 'tok' }
    mockGetGoogleConnection.mockResolvedValue(conn)
    mockEnsureFreshGoogleToken.mockResolvedValue(conn)
    mockCreateGmailDraft.mockResolvedValue({ draftId: 'draft-1', messageId: 'msg-1', threadId: 'thr-1' })
    setupScopes(['https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/calendar'])

    const res = await POST(makeRequest({
      provider: 'google',
      to: ['alice@example.com'],
      subject: 'Hi',
      body: 'Hello',
    }))

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data).toEqual({
      success: true,
      provider: 'google',
      draftId: 'draft-1',
      messageId: 'msg-1',
      threadId: 'thr-1',
    })
    expect(mockCreateGmailDraft).toHaveBeenCalledWith(conn, {
      to: ['alice@example.com'],
      cc: [],
      bcc: [],
      subject: 'Hi',
      body: "Hello\n\n--\nThis message was sent by Ethan's ScholarCal agent.",
      attachments: undefined,
    })
    expect(mockSendGmail).not.toHaveBeenCalled()
  })

  it('TC-MD-02: success — Outlook draft does not send mail', async () => {
    setupAuth()
    const conn = { id: 'c2', userId: 'user-123', accessToken: 'tok' }
    mockGetMicrosoftConnection.mockResolvedValue(conn)
    mockEnsureFreshMsToken.mockResolvedValue(conn)
    mockCreateMicrosoftDraft.mockResolvedValue({ draftId: 'draft-2' })
    setupScopes(['https://graph.microsoft.com/Mail.ReadWrite', 'https://graph.microsoft.com/Calendars.ReadWrite'])

    const res = await POST(makeRequest({
      provider: 'microsoft',
      to: ['bob@example.com'],
      subject: 'Meeting notes',
      body: 'Here are the notes.',
    }))

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data).toEqual({ success: true, provider: 'microsoft', draftId: 'draft-2' })
    expect(mockCreateMicrosoftDraft).toHaveBeenCalledWith(conn, expect.objectContaining({
      body: "Here are the notes.\n\n--\nThis message was sent by Ethan's ScholarCal agent.",
    }))
    expect(mockSendMicrosoftMail).not.toHaveBeenCalled()
  })

  it('TC-MD-03: 403 — missing Gmail scope', async () => {
    setupAuth()
    mockGetGoogleConnection.mockResolvedValue({ id: 'c1', userId: 'user-123', accessToken: 'tok' })
    setupScopes(['https://www.googleapis.com/auth/calendar'])

    const res = await POST(makeRequest({
      provider: 'google',
      to: ['alice@example.com'],
      subject: 'Hi',
      body: 'Hello',
    }))

    expect(res.status).toBe(403)
    const data = await res.json()
    expect(data.error).toBe('scope_required')
    expect(data.upgradeUrl).toContain('scope=mail')
    expect(mockCreateGmailDraft).not.toHaveBeenCalled()
  })

  it('TC-MD-04: 401 — expired Gmail auth during initial refresh returns reconnect guidance', async () => {
    setupAuth()
    const conn = { id: 'c1', userId: 'user-123', accessToken: 'tok', tokenExpiresAt: null }
    mockGetGoogleConnection.mockResolvedValue(conn)
    mockEnsureFreshGoogleToken.mockRejectedValue(new Error('GOOGLE_AUTH_EXPIRED'))
    setupScopes(['https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/calendar'])

    const res = await POST(makeRequest({
      provider: 'google',
      to: ['alice@example.com'],
      subject: 'Hi',
      body: 'Hello',
    }))

    expect(res.status).toBe(401)
    const data = await res.json()
    expect(data.error).toBe('auth_reconnect_required')
    expect(data.upgradeUrl).toContain('scope=mail')
    expect(mockCreateGmailDraft).not.toHaveBeenCalled()
  })

  it('TC-MD-05: 400 — invalid body', async () => {
    setupAuth()

    const res = await POST(makeRequest({
      provider: 'google',
      subject: 'Hi',
      body: 'Hello',
    }))

    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toBe('Validation failed')
  })

  it('TC-MD-06: 401 — unauthenticated', async () => {
    setupNoAuth()

    const res = await POST(makeRequest({
      provider: 'google',
      to: ['alice@example.com'],
      subject: 'Hi',
      body: 'Hello',
    }))

    expect(res.status).toBe(401)
  })
})
