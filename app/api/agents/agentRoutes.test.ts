import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Regression cover for the two ways API-key traffic died on the agents routes:
 *
 *  1. `agent_profiles` restricts writes with `auth.uid() = user_id`. An API-key
 *     request has no session, so writes issued on the anon client matched zero
 *     rows and surfaced as "Agent not found or not owned" for a row the caller
 *     genuinely owned. Writes must go through the service-role client with the
 *     ownership check kept explicit in the query.
 *
 *  2. GET treated "is authenticated" as "is the owner", so any signed-in user
 *     could read anyone's non-public agent profile.
 */

const adminFrom = vi.fn()
const anonFrom = vi.fn()
const resolveAuthMock = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: adminFrom }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ from: anonFrom }),
}))
vi.mock('@/lib/auth/resolveAuth', () => ({
  resolveAuth: (...args: unknown[]) => resolveAuthMock(...args),
}))

const { GET, PATCH } = await import('./[id]/route')

const AGENT_ID = 'fe2f061c-8821-4de5-9660-5d5397620e3c'
const OWNER = '0df3238d-6eb0-4845-a91f-0662fe5ef876'
const params = Promise.resolve({ id: AGENT_ID })

function selectReturning(row: Record<string, unknown> | null) {
  return () => ({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error: null }) }) }),
  })
}

/** Records the .eq() filters an update chain was given. */
function updateSpy(row: Record<string, unknown> | null) {
  const filters: Record<string, unknown> = {}
  const chain: any = {
    eq: (column: string, value: unknown) => {
      filters[column] = value
      return chain
    },
    select: () => ({ single: () => Promise.resolve({ data: row, error: row ? null : { message: 'no rows' } }) }),
  }
  return { from: () => ({ update: () => chain }), filters }
}

beforeEach(() => {
  vi.clearAllMocks()
  resolveAuthMock.mockResolvedValue(null)
})

describe('GET /api/agents/[id]', () => {
  it('returns a public profile without auth, and hides the owner id', async () => {
    anonFrom.mockImplementation(selectReturning({
      id: AGENT_ID, user_id: OWNER, display_name: 'I Risden', public_profile: true,
    }))

    const response = await GET(new Request('https://scholarcal.com/api/agents/x'), { params })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.agent.display_name).toBe('I Risden')
    expect(body.agent).not.toHaveProperty('user_id')
  })

  it('SECURITY: a signed-in non-owner cannot read a private profile', async () => {
    anonFrom.mockImplementation(selectReturning({
      id: AGENT_ID, user_id: OWNER, display_name: 'I Risden', public_profile: false,
    }))
    resolveAuthMock.mockResolvedValue({
      user: { id: 'some-other-user' }, authMethod: 'session', scopes: ['*'],
    })

    const response = await GET(new Request('https://scholarcal.com/api/agents/x'), { params })

    expect(response.status).toBe(404)
  })

  it('the owner can read their own private profile', async () => {
    anonFrom.mockImplementation(selectReturning({
      id: AGENT_ID, user_id: OWNER, display_name: 'I Risden', public_profile: false,
    }))
    resolveAuthMock.mockResolvedValue({
      user: { id: OWNER }, authMethod: 'api_key', scopes: ['agent:write'],
    })

    expect((await GET(new Request('https://scholarcal.com/api/agents/x'), { params })).status).toBe(200)
  })
})

describe('PATCH /api/agents/[id]', () => {
  function patchRequest(body: unknown) {
    return new Request('https://scholarcal.com/api/agents/x', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  it('writes through the admin client, not the anon client', async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: OWNER }, authMethod: 'api_key', scopes: ['agent:write'],
    })
    const spy = updateSpy({ id: AGENT_ID, display_name: 'I Risden', public_profile: true })
    adminFrom.mockImplementation(spy.from)

    const response = await PATCH(patchRequest({ public_profile: true }), { params })

    expect(response.status).toBe(200)
    expect(adminFrom).toHaveBeenCalledWith('agent_profiles')
    expect(anonFrom).not.toHaveBeenCalled()
  })

  it('still scopes the update to the caller, so the service role cannot cross accounts', async () => {
    resolveAuthMock.mockResolvedValue({
      user: { id: OWNER }, authMethod: 'api_key', scopes: ['agent:write'],
    })
    const spy = updateSpy({ id: AGENT_ID, public_profile: true })
    adminFrom.mockImplementation(spy.from)

    await PATCH(patchRequest({ public_profile: true }), { params })

    expect(spy.filters).toEqual({ id: AGENT_ID, user_id: OWNER })
  })

  it('rejects an unauthenticated caller before touching the database', async () => {
    resolveAuthMock.mockResolvedValue(null)

    const response = await PATCH(patchRequest({ public_profile: true }), { params })

    expect(response.status).toBe(401)
    expect(adminFrom).not.toHaveBeenCalled()
  })
})
