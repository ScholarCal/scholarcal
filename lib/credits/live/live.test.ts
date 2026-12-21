import { afterEach, expect, it, vi } from 'vitest'
import { creditsLive, reserveCredits, CreditError } from './index'
import { GET } from '@/app/api/public/v1/credits/route'

const { rpc, validate } = vi.hoisted(() => ({ rpc: vi.fn(), validate: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: validate, requireScope: (scopes: string[], s: string) => scopes.includes(s),
}))

const userId = 'ab471544-4e3c-4293-b42d-8e1206da0303'
const input = { userId, kind: 'ai_scheduling' as const, key: 'schedule:a' }
function enable() {
  vi.stubEnv('CREDITS_LIVE', 'true')
  vi.stubEnv('CREDITS_LIVE_USER_IDS', 'other, ' + userId)
}
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('CRD-007 requires both switches and exact identity', async () => {
  vi.stubEnv('CREDITS_LIVE_USER_IDS', userId)
  vi.stubEnv('CREDITS_LIVE', undefined)
  expect(creditsLive(userId)).toBe(false)
  enable()
  expect(creditsLive(userId)).toBe(true)
  expect(await reserveCredits({ ...input, userId: userId.slice(1) })).toBeNull()
  expect(rpc).not.toHaveBeenCalled()
})

it('CRD-009 reserves before work and never releases a settled operation', async () => {
  enable()
  rpc.mockResolvedValueOnce({ data: { version: 1, max: 3 } })
    .mockResolvedValueOnce({ data: { id: 'op' } }).mockResolvedValue({ data: true })
  const hold = await reserveCredits(input)
  await hold!.settle()
  await hold!.release()
  expect(rpc.mock.calls.map(c => c[0])).toEqual(['credit_quote', 'credit_reserve', 'credit_finish'])
  expect(rpc.mock.calls[2][1]).toMatchObject({ p_account: userId, p_operation: 'op', p_actual: 3 })
})

it.each(['AGENT_SPEND_CAP_REACHED', 'INSUFFICIENT_CREDITS', 'QUOTE_EXPIRED'])('CRD-009 preserves %s', async code => {
  enable()
  rpc.mockResolvedValueOnce({ data: { max: 3 } }).mockResolvedValueOnce({ error: { message: code } })
  await expect(reserveCredits(input)).rejects.toMatchObject({ code })
})

it('CRD-011 fails closed on missing authenticated key', async () => {
  enable()
  await expect(reserveCredits({ ...input, agent: { keyId: undefined, write: true } })).rejects.toBeInstanceOf(CreditError)
  expect(rpc).not.toHaveBeenCalled()
})

it('CRD-012 only reads for the enabled owner with read scope', async () => {
  const request = new Request('https://local/api/public/v1/credits?userId=someone')
  validate.mockResolvedValue({ userId, scopes: ['agent:read'] })
  vi.stubEnv('CREDITS_LIVE', 'false')
  expect((await GET(request)).status).toBe(404)
  enable()
  validate.mockResolvedValueOnce({ userId, scopes: [] })
  expect((await GET(request)).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockResolvedValue({ data: { balance: 77 } })
  expect(await (await GET(request)).json()).toEqual({ balance: 77 })
  expect(rpc).toHaveBeenCalledWith('credit_snapshot', { p_account: userId })
})

it('CRD-015 adds only the authenticated key’s own totals to agent reads', async () => {
  enable()
  validate.mockResolvedValue({ userId, keyId: 'my-key', scopes: ['agent:read'] })
  rpc.mockResolvedValueOnce({ data: { balance: 8 } }).mockResolvedValueOnce({
    data: [{ id: 'my-key', label: 'Private', spent: 7, held: 2, cap: 10 }],
  })
  const response = await GET(new Request('https://local/api/public/v1/credits?keyId=someone'))
  expect(await response.json()).toEqual({ balance: 8, agent: { spent: 7, held: 2, cap: 10 } })
  expect(rpc).toHaveBeenCalledWith('credit_key_usage', { p_account: userId, p_key: 'my-key' })
})
