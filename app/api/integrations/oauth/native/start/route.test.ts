import { beforeEach, describe, expect, it, vi } from 'vitest'

const { authenticateRequestMock, createNativeOAuthStateMock } = vi.hoisted(() => ({
  authenticateRequestMock: vi.fn(),
  createNativeOAuthStateMock: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticateRequestMock }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ admin: true }) }))
vi.mock('@/lib/integrations/nativeOAuthState', async () => {
  const actual = await vi.importActual<typeof import('@/lib/integrations/nativeOAuthState')>(
    '@/lib/integrations/nativeOAuthState',
  )
  return { ...actual, createNativeOAuthState: createNativeOAuthStateMock }
})

import { POST } from './route'

function connectionQuery(scopes: string[]) {
  const query: any = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: { scopes }, error: null })),
  }
  return query
}

describe('POST /api/integrations/oauth/native/start', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_APP_URL = 'https://scholarcal.com'
    process.env.GOOGLE_CLIENT_ID = 'google-client'
    createNativeOAuthStateMock.mockResolvedValue(`native.${'a'.repeat(40)}`)
  })

  it('rejects unauthenticated clients', async () => {
    authenticateRequestMock.mockResolvedValue(null)
    const response = await POST(new Request('https://scholarcal.com/api/integrations/oauth/native/start', {
      method: 'POST', body: JSON.stringify({ provider: 'google' }),
    }))
    expect(response.status).toBe(401)
  })

  it('returns a system-browser URL and retains existing grants', async () => {
    const query = connectionQuery(['https://www.googleapis.com/auth/gmail.send'])
    authenticateRequestMock.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { from: vi.fn(() => query) },
      authMode: 'bearer',
    })

    const response = await POST(new Request('https://scholarcal.com/api/integrations/oauth/native/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
      body: JSON.stringify({ provider: 'google', capability: 'calendar' }),
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    const url = new URL(body.authorizationUrl)
    expect(url.hostname).toBe('accounts.google.com')
    expect(url.searchParams.get('scope')).toContain('gmail.send')
    expect(createNativeOAuthStateMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: 'user-1', provider: 'google' }),
    )
  })

  async function inboxScopesFor(userId: string, existing: string[]) {
    const query = connectionQuery(existing)
    authenticateRequestMock.mockResolvedValue({
      user: { id: userId },
      supabase: { from: vi.fn(() => query) },
      authMode: 'bearer',
    })
    const response = await POST(new Request('https://scholarcal.com/api/integrations/oauth/native/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
      body: JSON.stringify({ provider: 'google', capability: 'inbox' }),
    }))
    expect(response.status).toBe(200)
    const body = await response.json()
    return new URL(body.authorizationUrl).searchParams.get('scope')?.split(' ') ?? []
  }

  it('SEC-009: never requests restricted Gmail scopes for a non-allowlisted user, even for capability=inbox', async () => {
    const scopes = await inboxScopesFor('user-1', [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.readonly',
    ])
    expect(scopes).toContain('https://www.googleapis.com/auth/calendar')
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.send')
    expect(scopes).not.toContain('https://www.googleapis.com/auth/gmail.readonly')
    expect(scopes).not.toContain('https://www.googleapis.com/auth/gmail.modify')
    expect(createNativeOAuthStateMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ requestedScopes: scopes }),
    )
  })

  it('SEC-009: the allowlisted owner still gets the inbox scopes', async () => {
    const scopes = await inboxScopesFor('0df3238d-6eb0-4845-a91f-0662fe5ef876', [])
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.readonly')
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.modify')
  })
})
