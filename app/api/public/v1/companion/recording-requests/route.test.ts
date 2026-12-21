import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeRecordingDb } from '@/lib/companion/testFakeDb'

const mocks = vi.hoisted(() => ({
  validate: vi.fn(),
  requireScope: vi.fn(),
  tier: vi.fn(),
  db: null as any,
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mocks.db }))
vi.mock('@/lib/auth/apiKey', () => ({ validateApiKeyFromHeader: mocks.validate, requireScope: mocks.requireScope }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: mocks.tier }))

import { POST } from './route'
import { GET } from './[id]/route'

const OWNER = '11111111-1111-4111-8111-111111111111'
const post = (body: unknown) => POST(new Request('https://scholarcal.com/api/public/v1/companion/recording-requests', {
  method: 'POST', headers: { Authorization: 'Bearer sc_test' }, body: JSON.stringify(body),
}))
const get = (id: string) => GET(new Request(`https://scholarcal.com/api/public/v1/companion/recording-requests/${id}`, {
  headers: { Authorization: 'Bearer sc_test' },
}), { params: Promise.resolve({ id }) })

describe('POST/GET /api/public/v1/companion/recording-requests (CMP-REC-001, CMP-REC-004)', () => {
  beforeEach(() => {
    vi.stubEnv('AGENT_COMPANION_RECORDING_ENABLED', '1')
    mocks.db = fakeRecordingDb({ presence: [{ user_id: OWNER, last_seen_at: new Date().toISOString() }] })
    mocks.validate.mockResolvedValue({ userId: OWNER, scopes: ['agent:read', 'agent:write'] })
    mocks.requireScope.mockReturnValue(true)
    mocks.tier.mockResolvedValue('pro')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('TC-CMP-REC-API-01: off by default (FEATURE_DISABLED) before touching the key or database', async () => {
    vi.stubEnv('AGENT_COMPANION_RECORDING_ENABLED', '')
    const response = await post({ title: 'Sync' })
    expect(response.status).toBe(503)
    expect((await response.json()).code).toBe('FEATURE_DISABLED')
    expect(mocks.validate).not.toHaveBeenCalled()
  })

  it('TC-CMP-REC-API-02: only an owner\u2019s scoped key can ask (401 / 403 agent:write)', async () => {
    mocks.validate.mockResolvedValueOnce(null)
    expect((await post({ title: 'Sync' })).status).toBe(401)
    mocks.requireScope.mockReturnValueOnce(false)
    expect((await post({ title: 'Sync' })).status).toBe(403)
    expect(mocks.requireScope).toHaveBeenLastCalledWith(['agent:read', 'agent:write'], 'agent:write')
  })

  it('TC-CMP-REC-API-03: Free plan → no_companion with the upgrade code and /download link', async () => {
    mocks.tier.mockResolvedValueOnce('free')
    const response = await post({ title: 'Sync', requester: 'Warden' })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ status: 'no_companion', code: 'COMPANION_UPGRADE_REQUIRED', download_url: 'https://scholarcal.com/download' })
  })

  it('TC-CMP-REC-API-04: files a pending request and the status read returns no recording or transcript data', async () => {
    const response = await post({ title: 'Design review', requester: 'Warden', participants: ['Ana'] })
    expect(response.status).toBe(202)
    const created = await response.json()
    expect(created.status).toBe('pending')
    const status = await (await get(created.id)).json()
    expect(status).toEqual({
      id: created.id, status: 'pending', title: 'Design review',
      created_at: created.created_at, expires_at: created.expires_at, decided_at: null,
    })
    expect(JSON.stringify(status)).not.toMatch(/meeting_id|transcript|summary/)
  })

  it('TC-CMP-REC-API-05: rejects unknown fields (no audio or transcript payloads accepted)', async () => {
    const response = await post({ title: 'Sync', transcript: 'secret' })
    expect(response.status).toBe(400)
  })

  it('TC-CMP-REC-API-06: another owner\u2019s request id reads as not found', async () => {
    const created = await (await post({ title: 'Sync' })).json()
    mocks.validate.mockResolvedValue({ userId: '22222222-2222-4222-8222-222222222222', scopes: ['agent:read'] })
    expect((await get(created.id)).status).toBe(404)
  })
})
