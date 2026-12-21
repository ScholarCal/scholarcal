import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAuth } from './resolveAuth'
import { generateApiKey } from './apiKey'

function createSupabaseMock(opts: {
  keyRow?: Record<string, unknown> | null
  sessionUser?: { id: string } | null
} = {}) {
  const maybeSingle = vi.fn(() => Promise.resolve({ data: opts.keyRow ?? null, error: null }))
  const from = vi.fn(() => ({
    select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) })),
    update: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })),
  }))
  const getUser = vi.fn(() =>
    Promise.resolve(
      opts.sessionUser
        ? { data: { user: opts.sessionUser }, error: null }
        : { data: { user: null }, error: { message: 'no session' } },
    ),
  )
  return { from, auth: { getUser } } as any
}

function requestWithAuth(header?: string): Request {
  return new Request('https://example.com/api/test', {
    headers: header ? { authorization: header } : {},
  })
}

beforeEach(() => vi.clearAllMocks())

describe('resolveAuth', () => {
  const { key } = generateApiKey()

  it('TC-RA-01: valid sc- key resolves to api_key auth with its scopes', async () => {
    const supabase = createSupabaseMock({
      keyRow: { id: 'k1', user_id: 'user-1', scopes: ['agent:read'], revoked_at: null, expires_at: null },
    })

    const result = await resolveAuth(requestWithAuth(`Bearer ${key}`), supabase, { adminClient: supabase })

    expect(result).toEqual({ user: { id: 'user-1' }, authMethod: 'api_key', scopes: ['agent:read'] })
  })

  it('TC-RA-02: expired key is rejected', async () => {
    const supabase = createSupabaseMock({
      keyRow: {
        id: 'k1',
        user_id: 'user-1',
        scopes: ['agent:read'],
        revoked_at: null,
        expires_at: new Date(Date.now() - 1000).toISOString(),
      },
      sessionUser: { id: 'session-user' },
    })

    expect(await resolveAuth(requestWithAuth(`Bearer ${key}`), supabase, { adminClient: supabase })).toBeNull()
  })

  it('TC-RA-03: revoked key is rejected', async () => {
    const supabase = createSupabaseMock({
      keyRow: {
        id: 'k1',
        user_id: 'user-1',
        scopes: ['agent:read'],
        revoked_at: new Date().toISOString(),
        expires_at: null,
      },
    })

    expect(await resolveAuth(requestWithAuth(`Bearer ${key}`), supabase, { adminClient: supabase })).toBeNull()
  })

  it('TC-RA-04: unknown sc- key does NOT fall through to session auth', async () => {
    const supabase = createSupabaseMock({ keyRow: null, sessionUser: { id: 'session-user' } })

    expect(await resolveAuth(requestWithAuth(`Bearer ${key}`), supabase, { adminClient: supabase })).toBeNull()
    expect(supabase.auth.getUser).not.toHaveBeenCalled()
  })

  it('TC-RA-05: non-sc bearer token falls through to session auth', async () => {
    const supabase = createSupabaseMock({ sessionUser: { id: 'session-user' } })

    const result = await resolveAuth(requestWithAuth('Bearer some-jwt'), supabase)

    expect(result).toEqual({ user: { id: 'session-user' }, authMethod: 'session', scopes: ['*'] })
  })

  it('TC-RA-06: no header + valid session resolves to session auth', async () => {
    const supabase = createSupabaseMock({ sessionUser: { id: 'session-user' } })

    const result = await resolveAuth(requestWithAuth(), supabase)

    expect(result?.authMethod).toBe('session')
  })

  it('TC-RA-07: no header and no session returns null', async () => {
    const supabase = createSupabaseMock({})

    expect(await resolveAuth(requestWithAuth(), supabase)).toBeNull()
  })

  // Regression: api_keys is RLS-protected by `auth.uid() = user_id`, and an
  // API-key request has no session. Validating the key against the caller's
  // anon client therefore returned zero rows and every valid key 401'd on
  // routes built with createClient() (/api/agents/[id], /api/agents/register).
  // The key lookup must go through the service-role client instead.
  it('TC-RA-08: api key is validated against the admin client, never the caller client', async () => {
    const caller = createSupabaseMock({ keyRow: null })          // RLS hides the row
    const admin = createSupabaseMock({
      keyRow: { id: 'k1', user_id: 'user-1', scopes: ['agent:write'], revoked_at: null, expires_at: null },
    })

    const result = await resolveAuth(requestWithAuth(`Bearer ${key}`), caller, { adminClient: admin })

    expect(result).toEqual({ user: { id: 'user-1' }, authMethod: 'api_key', scopes: ['agent:write'] })
    expect(admin.from).toHaveBeenCalledWith('api_keys')
    expect(caller.from).not.toHaveBeenCalled()
  })

  it('TC-RA-09: session path never builds an admin client', async () => {
    const supabase = createSupabaseMock({ sessionUser: { id: 'session-user' } })

    // No adminClient injected: if the session path touched it, createAdminClient()
    // would throw here because the service role key is absent under test.
    const result = await resolveAuth(requestWithAuth(), supabase)

    expect(result?.authMethod).toBe('session')
  })
})
