import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc }),
}))

import { POST } from './route'

const TOKEN = 'A'.repeat(32)

function request(body: unknown, ip = '203.0.113.7') {
  return new Request('https://scholarcal.com/api/invitations/respond', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  })
}

describe('POST /api/invitations/respond', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.INVITATION_RESPONSE_RATE_LIMIT_SECRET = 'test-rate-limit-secret'
    rpc.mockImplementation(async (name: string) => {
      if (name === 'consume_invitation_response_budget') return { data: true, error: null }
      if (name === 'respond_to_calendar_event_invitation_by_token') {
        return {
          data: [{
            invitation_status: 'accepted',
            responded_at: '2026-08-04T12:00:00.000Z',
            responded_via: 'link',
            requires_negotiation: false,
          }],
          error: null,
        }
      }
      throw new Error(`Unexpected RPC: ${name}`)
    })
  })

  it('TC-IRR-01: accepts a response without creating or checking a user session', async () => {
    const response = await POST(request({ token: TOKEN, response: 'accept' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      status: 'accepted',
      responded_at: '2026-08-04T12:00:00.000Z',
      responded_via: 'link',
      requires_negotiation: false,
    })
    expect(rpc).toHaveBeenLastCalledWith('respond_to_calendar_event_invitation_by_token', {
      p_token: TOKEN,
      p_response: 'accept',
    })
  })

  it.each(['accept', 'decline', 'reschedule'] as const)(
    'TC-IRR-02: forwards the %s transition to the token-aware RPC',
    async (answer) => {
      await POST(request({ token: TOKEN, response: answer }))
      expect(rpc).toHaveBeenCalledWith('respond_to_calendar_event_invitation_by_token', {
        p_token: TOKEN,
        p_response: answer,
      })
    },
  )

  it.each(['unknown', 'expired', 'cancelled'])(
    'TC-IRR-03: returns the same generic failure for an %s token',
    async () => {
      rpc.mockImplementation(async (name: string) => name === 'consume_invitation_response_budget'
        ? { data: true, error: null }
        : { data: null, error: { code: 'P0002', message: 'internal state' } })
      const response = await POST(request({ token: TOKEN, response: 'accept' }))
      expect(response.status).toBe(410)
      expect(await response.json()).toEqual({
        error: 'This invitation link is invalid or no longer available.',
        code: 'INVITATION_LINK_UNAVAILABLE',
      })
    },
  )

  it('TC-IRR-04: rate-limits before resolving the bearer token', async () => {
    rpc.mockResolvedValueOnce({ data: false, error: null })
    const response = await POST(request({ token: TOKEN, response: 'accept' }))
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('60')
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('TC-IRR-05: scopes rate-limit digests independently to token and IP', async () => {
    await POST(request({ token: TOKEN, response: 'accept' }, '198.51.100.4'))
    const budgetArgs = rpc.mock.calls[0][1]
    expect(budgetArgs.p_token_digest).toMatch(/^[0-9a-f]{64}$/)
    expect(budgetArgs.p_ip_digest).toMatch(/^[0-9a-f]{64}$/)
    expect(budgetArgs.p_token_digest).not.toBe(budgetArgs.p_ip_digest)
    expect(JSON.stringify(budgetArgs)).not.toContain(TOKEN)
    expect(JSON.stringify(budgetArgs)).not.toContain('198.51.100.4')
  })

  it('TC-IRR-06: fails closed when the deployment-wide limiter is unavailable', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'DB_DOWN', message: 'unavailable' } })
    const response = await POST(request({ token: TOKEN, response: 'accept' }))
    expect(response.status).toBe(503)
    expect(rpc).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })

  it('TC-IRR-07: never logs the bearer token when a transition fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    rpc.mockImplementation(async (name: string) => name === 'consume_invitation_response_budget'
      ? { data: true, error: null }
      : { data: null, error: { code: 'XX000', message: `failed for ${TOKEN}` } })
    const response = await POST(request({ token: TOKEN, response: 'accept' }))
    expect(response.status).toBe(500)
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(TOKEN)
    consoleError.mockRestore()
  })

  it('TC-IRR-08: rejects unsupported response words before database access', async () => {
    const response = await POST(request({ token: TOKEN, response: 'YES' }))
    expect(response.status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })
})
