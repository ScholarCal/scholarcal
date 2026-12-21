import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET, PATCH } from './route'

const { getUser, tier, rpc } = vi.hoisted(() => ({ getUser: vi.fn(), tier: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { getUser } }) }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: tier }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }))

const keyId = 'a2318826-24ba-4618-8fcb-b60d28d4b7de'
const patch = (body: unknown) => PATCH(new Request('https://local/api/credits', {
  method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
}))
beforeEach(() => {
  getUser.mockResolvedValue({ data: { user: { id: 'owner' } } })
  tier.mockResolvedValue('pro')
  vi.stubEnv('CREDITS_LIVE', 'true')
  vi.stubEnv('CREDITS_LIVE_USER_IDS', 'owner')
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('CRD-013 rejects missing sessions, including cap changes', async () => {
  getUser.mockResolvedValue({ data: { user: null } })
  expect((await GET()).status).toBe(401)
  expect((await patch({ keyId, cap: 2 })).status).toBe(401)
  expect(rpc).not.toHaveBeenCalled()
})
it('CRD-013 hides every surface outside the rollout except unlimited dev', async () => {
  vi.stubEnv('CREDITS_LIVE_USER_IDS', 'owner2')
  expect(await (await GET()).json()).toBeNull()
  expect((await patch({ keyId, cap: 2 })).status).toBe(404)
  expect(rpc).not.toHaveBeenCalled()
  tier.mockResolvedValue('dev')
  rpc.mockResolvedValue({ data: { unlimited: true } })
  expect(await (await GET()).json()).toMatchObject({ unlimited: true, live: false })
})
it('CRD-014 returns private live data for the session owner', async () => {
  rpc.mockResolvedValue({ data: { balance: 30 } })
  const result = await GET()
  expect(result.headers.get('cache-control')).toContain('no-store')
  expect(await result.json()).toMatchObject({ balance: 30, live: true })
  expect(rpc).toHaveBeenCalledWith('credit_usage', { p_account: 'owner' })
})
it('CRD-015 accepts only bounded whole caps, never owner or permission overrides', async () => {
  for (const body of [{ keyId: 'bad', cap: 5 }, { keyId, cap: 1, allow_writes: true },
    ...[-1, 1.5, 2147483648, '10', null].map(cap => ({ keyId, cap }))]) {
    expect((await patch(body)).status).toBe(400)
  }
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ data: true })
  expect((await patch({ keyId, cap: 5 })).status).toBe(404)
  expect((await patch({ keyId, cap: 0 })).ok).toBe(true)
  expect(rpc).toHaveBeenLastCalledWith('credit_set_cap', { p_account: 'owner', p_key: keyId, p_cap: 0 })
})
