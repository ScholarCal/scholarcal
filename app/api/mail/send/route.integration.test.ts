import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Mock Supabase client
const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSelect = vi.fn()
const mockEq = vi.fn()
const mockMaybeSingle = vi.fn()
const mockInsert = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}))

vi.mock('@/lib/billing/serverEntitlements', () => ({
  resolveFreshBillingTier: vi.fn(async () => 'max'),
}))

// Mock Google functions
const mockGetGoogleConnection = vi.fn()
const mockEnsureFreshGoogleToken = vi.fn()
const mockSendGmail = vi.fn()

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: (...args: unknown[]) => mockGetGoogleConnection(...args),
  ensureFreshToken: (...args: unknown[]) => mockEnsureFreshGoogleToken(...args),
  sendGmail: (...args: unknown[]) => mockSendGmail(...args),
}))

// Mock Microsoft functions
const mockGetMicrosoftConnection = vi.fn()
const mockEnsureFreshMsToken = vi.fn()
const mockSendMicrosoftMail = vi.fn()

vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: (...args: unknown[]) => mockGetMicrosoftConnection(...args),
  ensureFreshToken: (...args: unknown[]) => mockEnsureFreshMsToken(...args),
  sendMicrosoftMail: (...args: unknown[]) => mockSendMicrosoftMail(...args),
}))

// Import after mocks
const { POST } = await import('./route')

function makeRequest(body: unknown): Request {
  return new Request('http://localhost:3001/api/mail/send', {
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
  // Chain: from → select → eq → eq → maybeSingle
  mockFrom.mockReturnValue({
    select: () => ({
      eq: () => ({
        gte: () => Promise.resolve({ count: 0, error: null }),
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: { scopes }, error: null }),
        }),
      }),
    }),
    insert: () => ({ then: (ok: () => void) => ok() }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('POST /api/mail/send', () => {
  it('TC-MS-01: success — Gmail send', async () => {
    setupAuth()
    const conn = { id: 'c1', userId: 'user-123', accessToken: 'tok' }
    mockGetGoogleConnection.mockResolvedValue(conn)
    mockEnsureFreshGoogleToken.mockResolvedValue(conn)
    mockSendGmail.mockResolvedValue({ messageId: 'msg-1', threadId: 'thr-1' })
    setupScopes(['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar'])

    const res = await POST(makeRequest({
      provider: 'google',
      to: ['alice@example.com'],
      subject: 'Hi',
      body: 'Hello',
    }))

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.success).toBe(true)
    expect(data.provider).toBe('google')
    expect(data.messageId).toBe('msg-1')
    expect(mockSendGmail).toHaveBeenCalledWith(conn, expect.objectContaining({
      body: "Hello\n\n--\nThis message was sent by Ethan's ScholarCal agent.",
    }))
  })

  it('TC-MS-02: success — Outlook send', async () => {
    setupAuth()
    const conn = { id: 'c2', userId: 'user-123', accessToken: 'tok' }
    mockGetMicrosoftConnection.mockResolvedValue(conn)
    mockEnsureFreshMsToken.mockResolvedValue(conn)
    mockSendMicrosoftMail.mockResolvedValue({ success: true })
    setupScopes(['https://graph.microsoft.com/Mail.Send', 'https://graph.microsoft.com/Calendars.ReadWrite'])

    const res = await POST(makeRequest({
      provider: 'microsoft',
      to: ['bob@example.com'],
      subject: 'Meeting notes',
      body: 'Here are the notes.',
    }))

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.success).toBe(true)
    expect(data.provider).toBe('microsoft')
    expect(mockSendMicrosoftMail).toHaveBeenCalledWith(conn, expect.objectContaining({
      body: "Here are the notes.\n\n--\nThis message was sent by Ethan's ScholarCal agent.",
    }))
  })

  it('TC-MS-03: 403 — missing Gmail scope', async () => {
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
  })

  it('TC-MS-03b: 401 — expired Gmail auth during initial refresh returns reconnect guidance', async () => {
    setupAuth()
    const conn = { id: 'c1', userId: 'user-123', accessToken: 'tok', tokenExpiresAt: null }
    mockGetGoogleConnection.mockResolvedValue(conn)
    mockEnsureFreshGoogleToken.mockRejectedValue(new Error('GOOGLE_AUTH_EXPIRED'))
    setupScopes(['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar'])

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
    expect(mockSendGmail).not.toHaveBeenCalled()
  })

  it('TC-MS-03c: 401 — expired Gmail auth after send retry returns reconnect guidance', async () => {
    setupAuth()
    const conn = { id: 'c1', userId: 'user-123', accessToken: 'tok', tokenExpiresAt: '2099-01-01T00:00:00Z' }
    mockGetGoogleConnection.mockResolvedValue(conn)
    mockEnsureFreshGoogleToken
      .mockResolvedValueOnce(conn)
      .mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))
    mockSendGmail.mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))
    setupScopes(['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar'])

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
  })

  it('TC-MS-04: 404 — no connection', async () => {
    setupAuth()
    mockGetGoogleConnection.mockResolvedValue(null)

    const res = await POST(makeRequest({
      provider: 'google',
      to: ['alice@example.com'],
      subject: 'Hi',
      body: 'Hello',
    }))

    expect(res.status).toBe(404)
    const data = await res.json()
    expect(data.error).toBe('no_connection')
  })

  it('TC-MS-05: 400 — invalid body (missing subject)', async () => {
    setupAuth()

    const res = await POST(makeRequest({
      provider: 'google',
      to: ['alice@example.com'],
      body: 'Hello',
    }))

    expect(res.status).toBe(400)
    const data = await res.json()
    expect(data.error).toBe('Validation failed')
  })

  it('TC-MS-06: 401 — unauthenticated', async () => {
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
