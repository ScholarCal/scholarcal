import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { createClientMock, createAdminClientMock, consumeNativeOAuthStateMock, cookiesMock, runGoogleSyncMock, persistGoogleOAuthConnectionMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  createAdminClientMock: vi.fn(),
  consumeNativeOAuthStateMock: vi.fn(),
  cookiesMock: vi.fn(),
  runGoogleSyncMock: vi.fn(),
  persistGoogleOAuthConnectionMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: createClientMock,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: createAdminClientMock,
}))

vi.mock('@/lib/integrations/nativeOAuthState', async () => {
  const actual = await vi.importActual<typeof import('@/lib/integrations/nativeOAuthState')>('@/lib/integrations/nativeOAuthState')
  return { ...actual, consumeNativeOAuthState: consumeNativeOAuthStateMock }
})

vi.mock('next/headers', () => ({
  cookies: cookiesMock,
}))

vi.mock('@/lib/integrations/googleSyncWorker', () => ({
  runGoogleSync: runGoogleSyncMock,
}))

vi.mock('@/lib/integrations/googleConnection', () => ({
  persistGoogleOAuthConnection: persistGoogleOAuthConnectionMock,
}))

import { GET } from './route'

describe('GET /api/integrations/google/callback', () => {
  afterEach(() => vi.unstubAllEnvs())

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NODE_ENV', 'test')
    process.env.GOOGLE_CLIENT_ID = 'client-id'
    process.env.GOOGLE_CLIENT_SECRET = 'client-secret'

    cookiesMock.mockResolvedValue({
      get: vi.fn(() => ({ value: 'state-123' })),
      set: vi.fn(),
    })

    runGoogleSyncMock.mockResolvedValue(undefined)
    persistGoogleOAuthConnectionMock.mockResolvedValue(undefined)
    consumeNativeOAuthStateMock.mockResolvedValue(null)
  })

  it('does not clobber refresh_token when token exchange omits refresh_token', async () => {
    const supabaseMock = {
      auth: {
        getUser: vi.fn(async () => ({
          data: { user: { id: 'user-1', email: 'user@example.com' } },
          error: null,
        })),
      },
    }

    createClientMock.mockResolvedValue(supabaseMock)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          access_token: 'access-123',
          expires_in: 3600,
          scope: 'openid email profile',
        }),
      }))
    )

    const res = await GET(new Request('http://localhost/api/integrations/google/callback?code=code-1&state=state-123'))

    expect(res.status).toBe(302)
    expect(persistGoogleOAuthConnectionMock).toHaveBeenCalledWith(
      supabaseMock,
      expect.objectContaining({
        userId: 'user-1',
        accessToken: 'access-123',
        scope: 'openid email profile',
      })
    )

    const payload = persistGoogleOAuthConnectionMock.mock.calls[0][1]
    expect(payload.refreshToken).toBeUndefined()
  })

  async function browserCallbackScope(user: { id: string; email?: string }, grantedScope: string) {
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user }, error: null })) },
    })
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ access_token: 'access-123', expires_in: 3600, scope: grantedScope }),
    })))
    const res = await GET(new Request('http://localhost/api/integrations/google/callback?code=code-1&state=state-123'))
    expect(res.status).toBe(302)
    return persistGoogleOAuthConnectionMock.mock.calls.at(-1)![1].scope as string
  }

  const RESTRICTED_GRANT = [
    'https://www.googleapis.com/auth/calendar',
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.modify',
  ].join(' ')

  it('SEC-009: does not record restricted Gmail grants for a non-allowlisted user (edited consent URL)', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    const scope = await browserCallbackScope({ id: 'user-1', email: 'user@example.com' }, RESTRICTED_GRANT)
    expect(scope.split(' ')).toEqual([
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/gmail.send',
    ])
  })

  it('SEC-009: keeps restricted Gmail grants for allowlisted users (env email or owner id)', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'user@example.com')
    expect(await browserCallbackScope({ id: 'user-1', email: 'user@example.com' }, RESTRICTED_GRANT)).toBe(RESTRICTED_GRANT)
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    expect(await browserCallbackScope({ id: '0df3238d-6eb0-4845-a91f-0662fe5ef876' }, RESTRICTED_GRANT)).toBe(RESTRICTED_GRANT)
  })

  it('SEC-009: strips restricted grants on the native handoff for a non-allowlisted user', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    createAdminClientMock.mockReturnValue({})
    consumeNativeOAuthStateMock.mockResolvedValue({
      userId: 'native-user', provider: 'google', requestedScopes: [], returnUrl: 'scholarcal://oauth/google',
    })
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ access_token: 'native-access', expires_in: 3600, scope: RESTRICTED_GRANT }),
    })))
    await GET(new Request(`https://scholarcal.com/api/integrations/google/callback?code=code-1&state=native.${'b'.repeat(40)}`))
    const scope = persistGoogleOAuthConnectionMock.mock.calls.at(-1)![1].scope as string
    expect(scope).not.toContain('gmail.readonly')
    expect(scope).not.toContain('gmail.modify')
    expect(scope).toContain('gmail.send')
  })

  it('rejects state mismatch in production before auth/session side effects', async () => {
    vi.stubEnv('NODE_ENV', 'production')

    const cookieSetMock = vi.fn()
    cookiesMock.mockResolvedValue({
      get: vi.fn(() => ({ value: 'state-cookie' })),
      set: cookieSetMock,
    })

    const supabaseMock = {
      auth: {
        getUser: vi.fn(),
      },
    }
    createClientMock.mockResolvedValue(supabaseMock)

    const res = await GET(new Request('http://localhost/api/integrations/google/callback?code=code-1&state=state-query'))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain('Invalid OAuth state')
    expect(createClientMock).not.toHaveBeenCalled()
    expect(supabaseMock.auth.getUser).not.toHaveBeenCalled()
    expect(cookieSetMock).not.toHaveBeenCalled()
    expect(persistGoogleOAuthConnectionMock).not.toHaveBeenCalled()
    expect(runGoogleSyncMock).not.toHaveBeenCalled()
  })

  it('consumes native state without browser cookies and returns to the custom scheme', async () => {
    const adminMock = {}
    createAdminClientMock.mockReturnValue(adminMock)
    consumeNativeOAuthStateMock.mockResolvedValue({
      userId: 'native-user',
      provider: 'google',
      requestedScopes: ['https://www.googleapis.com/auth/calendar'],
      returnUrl: 'scholarcal://oauth/google',
    })
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ access_token: 'native-access', expires_in: 3600, scope: 'calendar' }),
    })))

    const state = `native.${'a'.repeat(40)}`
    const response = await GET(new Request(`https://scholarcal.com/api/integrations/google/callback?code=code-1&state=${state}`))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('scholarcal://oauth/google?status=connected')
    expect(cookiesMock).not.toHaveBeenCalled()
    expect(persistGoogleOAuthConnectionMock).toHaveBeenCalledWith(
      adminMock,
      expect.objectContaining({ userId: 'native-user' }),
    )
  })
})
