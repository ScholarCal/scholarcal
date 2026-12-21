import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('no database in this test') } }))

import { GoogleAgentConsentRequiredError, resolveGoogleAgentAccess } from './access'
import { googleAgentMcpMode } from './config'
import { currentAgentFeature, runAsAgent, runAsOwner } from './origin'
import type { GoogleAgentGrant, GoogleAgentGrantRepository } from './agentGrant'

const CREDS = { GOOGLE_AGENT_CLIENT_ID: 'agent-id', GOOGLE_AGENT_CLIENT_SECRET: 'agent-secret', GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: 'agent-token-key' }

function grants(grant: GoogleAgentGrant | null): GoogleAgentGrantRepository {
  return { find: vi.fn(async () => grant), save: vi.fn(async () => {}), remove: vi.fn(async () => grant) }
}

const ACTIVE: GoogleAgentGrant = {
  userId: 'u1',
  accessToken: 'tok',
  refreshToken: 'refresh',
  tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
  scopes: ['https://www.googleapis.com/auth/calendar'],
  status: 'active',
}

describe('origin', () => {
  it('marks agent work and lets an owner step end it', async () => {
    expect(currentAgentFeature()).toBeNull()
    await runAsAgent('ask_scholarcal', async () => {
      expect(currentAgentFeature()).toBe('ask_scholarcal')
      await runAsOwner(async () => expect(currentAgentFeature()).toBeNull())
      await Promise.resolve()
      expect(currentAgentFeature()).toBe('ask_scholarcal')
    })
    expect(currentAgentFeature()).toBeNull()
  })
})

describe('googleAgentMcpMode', () => {
  it('is off unless the agent client is configured', () => {
    expect(googleAgentMcpMode({})).toBe('off')
    expect(googleAgentMcpMode({ GOOGLE_AGENT_MCP_MODE: 'require' })).toBe('off')
    expect(googleAgentMcpMode({ GOOGLE_AGENT_MCP_MODE: 'Require', ...CREDS })).toBe('require')
    expect(googleAgentMcpMode({ GOOGLE_AGENT_MCP_MODE: 'sometimes', ...CREDS })).toBe('off')
  })

  it('is off until the token encryption key is set', () => {
    const { GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: _key, ...clientOnly } = CREDS
    expect(googleAgentMcpMode({ GOOGLE_AGENT_MCP_MODE: 'prefer', ...clientOnly })).toBe('off')
    expect(googleAgentMcpMode({ GOOGLE_AGENT_MCP_MODE: 'prefer', ...clientOnly, GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: ' ' })).toBe('off')
    expect(googleAgentMcpMode({ GOOGLE_AGENT_MCP_MODE: 'prefer', ...CREDS })).toBe('prefer')
  })
})

describe('resolveGoogleAgentAccess', () => {
  it('keeps the owner\'s own calls on REST whatever the mode', async () => {
    const repo = grants(ACTIVE)
    await expect(resolveGoogleAgentAccess('u1', { grants: repo, env: { GOOGLE_AGENT_MCP_MODE: 'require', ...CREDS } })).resolves.toEqual({ via: 'rest' })
    expect(repo.find).not.toHaveBeenCalled()
  })

  it('keeps agent calls on REST while the mode is off', async () => {
    const access = await runAsAgent('automation', () => resolveGoogleAgentAccess('u1', { grants: grants(ACTIVE), env: CREDS }))
    expect(access.via).toBe('rest')
  })

  it('falls back to REST in prefer mode when the owner has not granted the agent client', async () => {
    const access = await runAsAgent('automation', () => resolveGoogleAgentAccess('u1', { grants: grants(null), env: { GOOGLE_AGENT_MCP_MODE: 'prefer', ...CREDS } }))
    expect(access.via).toBe('rest')
  })

  it('refuses REST in require mode when there is no grant', async () => {
    await expect(runAsAgent('automation', () => resolveGoogleAgentAccess('u1', { grants: grants(null), env: { GOOGLE_AGENT_MCP_MODE: 'require', ...CREDS } })))
      .rejects.toBeInstanceOf(GoogleAgentConsentRequiredError)
    const revoked = { ...ACTIVE, status: 'revoked' as const }
    await expect(runAsAgent('automation', () => resolveGoogleAgentAccess('u1', { grants: grants(revoked), env: { GOOGLE_AGENT_MCP_MODE: 'require', ...CREDS } })))
      .rejects.toBeInstanceOf(GoogleAgentConsentRequiredError)
  })

  it('hands back MCP clients for agent calls with a grant', async () => {
    const access = await runAsAgent('ask_scholarcal', () => resolveGoogleAgentAccess('u1', {
      grants: grants(ACTIVE), verifyAccount: async () => true, env: { GOOGLE_AGENT_MCP_MODE: 'prefer', ...CREDS },
    }))
    expect(access).toMatchObject({ via: 'mcp', feature: 'ask_scholarcal', scopes: ACTIVE.scopes })
  })

  it('blocks the agent grant after the connected Google account changes', async () => {
    const verifyAccount = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const requestAccess = () => runAsAgent('automation', () => resolveGoogleAgentAccess('u1', {
      grants: grants(ACTIVE), verifyAccount, env: { GOOGLE_AGENT_MCP_MODE: 'require', ...CREDS },
    }))
    await expect(requestAccess()).resolves.toMatchObject({ via: 'mcp' })
    await expect(requestAccess()).rejects.toBeInstanceOf(GoogleAgentConsentRequiredError)
    expect(verifyAccount).toHaveBeenCalledWith('u1', 'tok')
  })

  it('turns an expired grant into a reconnect prompt on the first call', async () => {
    const expired = { ...ACTIVE, accessToken: 'old', tokenExpiresAt: new Date(Date.now() - 1000).toISOString() }
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
      throw new Error('the MCP server should not be called without a token')
    }) as unknown as typeof fetch
    await expect(runAsAgent('ask_scholarcal', () => resolveGoogleAgentAccess('u1', {
      grants: grants(expired), fetchImpl, env: { GOOGLE_AGENT_MCP_MODE: 'require', ...CREDS },
    }))).rejects.toBeInstanceOf(GoogleAgentConsentRequiredError)
  })
})
