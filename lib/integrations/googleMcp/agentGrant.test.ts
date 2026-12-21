import { describe, expect, it, vi } from 'vitest'
import { GoogleAgentTokens, revokeGoogleToken, SupabaseGoogleAgentGrantRepository, type GoogleAgentGrant, type GoogleAgentGrantRepository } from './agentGrant'

const ENV = { GOOGLE_AGENT_CLIENT_ID: 'agent-id', GOOGLE_AGENT_CLIENT_SECRET: 'agent-secret' }

function repo(): GoogleAgentGrantRepository & { saved: GoogleAgentGrant[] } {
  const saved: GoogleAgentGrant[] = []
  return { saved, find: vi.fn(async () => null), save: vi.fn(async (grant: GoogleAgentGrant) => { saved.push(grant) }), remove: vi.fn(async () => null) }
}

const grant = (overrides: Partial<GoogleAgentGrant> = {}): GoogleAgentGrant => ({
  userId: 'u1',
  accessToken: 'tok',
  refreshToken: 'refresh',
  tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
  scopes: [],
  status: 'active',
  ...overrides,
})

describe('GoogleAgentTokens', () => {
  it('uses a token that is still fresh without calling Google', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    await expect(new GoogleAgentTokens(grant(), repo(), fetchImpl, ENV).accessToken()).resolves.toBe('tok')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refreshes near expiry with the agent client and saves the new token', async () => {
    const store = repo()
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = new URLSearchParams(String(init.body))
      expect(body.get('client_id')).toBe('agent-id')
      expect(body.get('refresh_token')).toBe('refresh')
      return new Response(JSON.stringify({ access_token: 'new-tok', expires_in: 3600 }), { status: 200 })
    }) as unknown as typeof fetch
    const tokens = new GoogleAgentTokens(grant({ tokenExpiresAt: new Date(Date.now() + 60_000).toISOString() }), store, fetchImpl, ENV)
    await expect(tokens.accessToken()).resolves.toBe('new-tok')
    expect(store.saved.at(-1)).toMatchObject({ accessToken: 'new-tok', refreshToken: 'refresh', status: 'active' })
  })

  it('marks the grant expired and asks for consent when Google says invalid_grant', async () => {
    const store = repo()
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })) as unknown as typeof fetch
    await expect(new GoogleAgentTokens(grant(), store, fetchImpl, ENV).accessToken({ force: true })).rejects.toThrow('GOOGLE_AGENT_CONSENT_REQUIRED')
    expect(store.saved.at(-1)).toMatchObject({ accessToken: null, status: 'expired' })
  })

  it('does not mark the grant expired on a passing Google error', async () => {
    const store = repo()
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 })) as unknown as typeof fetch
    await expect(new GoogleAgentTokens(grant(), store, fetchImpl, ENV).accessToken({ force: true })).rejects.toThrow('GOOGLE_AGENT_TOKEN_REFRESH_FAILED:500')
    expect(store.saved).toHaveLength(0)
  })

  it('refuses to refresh without the agent client configured', async () => {
    await expect(new GoogleAgentTokens(grant(), repo(), fetch, {}).accessToken({ force: true })).rejects.toThrow('GOOGLE_AGENT_CLIENT_NOT_CONFIGURED')
  })
})

describe('revokeGoogleToken', () => {
  it('posts the token to Google and propagates a network failure', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch
    await expect(revokeGoogleToken('tok', fetchImpl)).rejects.toThrow('offline')
    expect(fetchImpl).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', expect.objectContaining({ method: 'POST' }))
    await revokeGoogleToken(null, fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})

describe('SupabaseGoogleAgentGrantRepository', () => {
  const KEYED = { GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: 'test-token-key' }

  function table() {
    let stored: Record<string, unknown> | null = null
    const chain: any = {
      upsert: vi.fn(async (row: Record<string, unknown>) => { stored = { ...row }; return { error: null } }),
      select: () => chain, eq: () => chain,
      maybeSingle: async () => ({ data: stored, error: null }),
    }
    return { db: { from: () => chain }, stored: () => stored }
  }

  it('stores the tokens encrypted and reads them back', async () => {
    const { db, stored } = table()
    const grants = new SupabaseGoogleAgentGrantRepository(db, KEYED)
    await grants.save(grant({ accessToken: 'ya29.access', refreshToken: '1//refresh' }))
    expect(JSON.stringify(stored())).not.toMatch(/ya29\.access|1\/\/refresh/)
    await expect(grants.find('u1')).resolves.toMatchObject({ accessToken: 'ya29.access', refreshToken: '1//refresh' })
  })

  it('reads a token it cannot decrypt as missing, so the owner is asked to grant again', async () => {
    const { db } = table()
    await new SupabaseGoogleAgentGrantRepository(db, KEYED).save(grant())
    const otherKey = new SupabaseGoogleAgentGrantRepository(db, { GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: 'rotated' })
    await expect(otherKey.find('u1')).resolves.toMatchObject({ accessToken: null, refreshToken: null })
  })
})
