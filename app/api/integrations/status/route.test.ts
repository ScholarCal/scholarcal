import { beforeEach, describe, expect, it, vi } from 'vitest'

const { authenticateRequestMock, eqMock } = vi.hoisted(() => ({
  authenticateRequestMock: vi.fn(),
  eqMock: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: authenticateRequestMock,
}))

import { GET } from './route'

describe('GET /api/integrations/status authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    eqMock.mockResolvedValue({
      data: [{ provider: 'google', status: 'active', last_sync_at: null, user_email: 'mobile@example.com' }],
      error: null,
    })
  })

  it('uses the authenticated request RLS client and bearer user', async () => {
    const selectMock = vi.fn(() => ({ eq: eqMock }))
    const rlsClient = { from: vi.fn(() => ({ select: selectMock })) }
    authenticateRequestMock.mockResolvedValue({
      supabase: rlsClient,
      user: { id: 'mobile-user' },
      authMode: 'bearer',
    })
    const request = new Request('https://scholarcal.com/api/integrations/status', {
      headers: { authorization: 'Bearer mobile-access-token' },
    })

    const response = await GET(request)

    expect(response.status).toBe(200)
    expect(authenticateRequestMock).toHaveBeenCalledWith(request)
    expect(rlsClient.from).toHaveBeenCalledWith('calendar_integrations')
    expect(eqMock).toHaveBeenCalledWith('user_id', 'mobile-user')
  })

  it('SEC-009: exposes capabilities.inboxBeta false for non-allowlisted users and true for the owner', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    const selectMock = vi.fn(() => ({ eq: eqMock }))
    const rlsClient = { from: vi.fn(() => ({ select: selectMock })) }

    authenticateRequestMock.mockResolvedValue({ supabase: rlsClient, user: { id: 'regular-user' }, authMode: 'cookie' })
    const denied = await (await GET(new Request('https://scholarcal.com/api/integrations/status'))).json()
    expect(denied.capabilities).toEqual({ inboxBeta: false })
    expect(denied.connections).toHaveLength(1)

    authenticateRequestMock.mockResolvedValue({
      supabase: rlsClient, user: { id: '0df3238d-6eb0-4845-a91f-0662fe5ef876' }, authMode: 'cookie',
    })
    const allowed = await (await GET(new Request('https://scholarcal.com/api/integrations/status'))).json()
    expect(allowed.capabilities).toEqual({ inboxBeta: true })
    vi.unstubAllEnvs()
  })

  it('exposes the Settings consent link only with agent MCP enabled', async () => {
    const supabase = { from: () => ({ select: () => ({ eq: eqMock }) }) }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user' } })
    const request = new Request('https://scholarcal.com/api/integrations/status')
    try {
      vi.stubEnv('GOOGLE_AGENT_CLIENT_ID', 'agent-client')
      vi.stubEnv('GOOGLE_AGENT_CLIENT_SECRET', 'agent-secret')
      vi.stubEnv('GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY', 'agent-token-key')
      vi.stubEnv('GOOGLE_AGENT_MCP_MODE', 'off')
      expect(await (await GET(request)).json()).toMatchObject({ googleAgentConnectUrl: null })
      vi.stubEnv('GOOGLE_AGENT_MCP_MODE', 'require')
      expect(await (await GET(request)).json()).toMatchObject({
        googleAgentConnectUrl: '/api/integrations/google/agent/connect',
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('returns 401 before querying when authentication fails', async () => {
    authenticateRequestMock.mockResolvedValue(null)

    const response = await GET(new Request('https://scholarcal.com/api/integrations/status'))

    expect(response.status).toBe(401)
    expect(eqMock).not.toHaveBeenCalled()
  })

  it('preserves an expired Calendly status so Settings can offer Reconnect', async () => {
    eqMock.mockResolvedValue({
      data: [{
        provider: 'calendly',
        status: 'expired',
        last_sync_at: null,
        user_email: null,
      }],
      error: null,
    })
    const selectMock = vi.fn(() => ({ eq: eqMock }))
    const rlsClient = { from: vi.fn(() => ({ select: selectMock })) }
    authenticateRequestMock.mockResolvedValue({
      supabase: rlsClient,
      user: { id: 'mobile-user' },
      authMode: 'bearer',
    })

    const response = await GET(new Request('https://scholarcal.com/api/integrations/status'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.connections).toEqual([expect.objectContaining({
      provider: 'calendly',
      status: 'expired',
    })])
  })
})
