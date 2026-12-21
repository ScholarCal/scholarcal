import { beforeEach, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({ auth: vi.fn(), tier: vi.fn(), create: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: f.auth }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: f.tier }))
vi.mock('@elevenlabs/elevenlabs-js', () => ({
  ElevenLabsClient: class { tokens = { singleUse: { create: f.create } } },
}))
import { POST } from './route'

const call = () => POST(new Request('https://scholarcal.com/api/meetings/transcribe-token', { method: 'POST' }))
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('ELEVENLABS_API_KEY', 'key')
  f.auth.mockResolvedValue({ user: { id: 'u' } })
  f.create.mockResolvedValue({ token: 'single-use' })
})

it('TC-MTG-CAP-04: free accounts get 403 UPGRADE_REQUIRED and no token is minted', async () => {
  f.tier.mockResolvedValue('free')
  const res = await call()
  expect(res.status).toBe(403)
  expect((await res.json()).code).toBe('UPGRADE_REQUIRED')
  expect(f.tier).toHaveBeenCalledWith('u')
  expect(f.create).not.toHaveBeenCalled()
})

it.each(['pro', 'max', 'team_pro', 'team_max', 'dev'])('TC-MTG-CAP-05: %s accounts get a realtime token', async tier => {
  f.tier.mockResolvedValue(tier)
  const res = await call()
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ token: 'single-use' })
  expect(res.headers.get('cache-control')).toBe('no-store')
})

it('TC-MTG-CAP-06: fails closed when the plan cannot be resolved, and requires auth', async () => {
  f.tier.mockRejectedValue(new Error('BILLING_LOOKUP_FAILED'))
  expect((await call()).status).toBe(503)
  f.auth.mockResolvedValueOnce(null)
  expect((await call()).status).toBe(401)
  expect(f.create).not.toHaveBeenCalled()
})
