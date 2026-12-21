import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeRecordingDb } from '@/lib/companion/testFakeDb'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), db: null as any }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: mocks.auth }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mocks.db }))

import { POST } from './route'

const OWNER = '11111111-1111-4111-8111-111111111111'
const ID = '00000000-0000-4000-8000-000000000001'
const answer = (decision: string, id = ID) => POST(new Request(`http://localhost/api/companion/recording-requests/${id}`, {
  method: 'POST', body: JSON.stringify({ decision }),
}), { params: Promise.resolve({ id }) })

describe('POST /api/companion/recording-requests/[id] (CMP-REC-003)', () => {
  beforeEach(() => {
    vi.stubEnv('AGENT_COMPANION_RECORDING_ENABLED', '1')
    const now = Date.now()
    mocks.db = fakeRecordingDb({ requests: [{
      id: ID, user_id: OWNER, status: 'pending', title: 'Sync', requester_label: 'Warden',
      created_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 60_000).toISOString(), decided_at: null,
    }] })
    mocks.auth.mockResolvedValue({ user: { id: OWNER } })
  })
  afterEach(() => vi.unstubAllEnvs())

  it('TC-CMP-REC-DEC-01: requires a signed-in session (API keys are not accepted)', async () => {
    mocks.auth.mockResolvedValueOnce(null)
    expect((await answer('started')).status).toBe(401)
    expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request))
  })

  it('TC-CMP-REC-DEC-02: records the owner\u2019s answer once', async () => {
    const response = await answer('declined')
    expect(response.status).toBe(200)
    expect((await response.json()).status).toBe('declined')
    expect((await answer('started')).status).toBe(409)
  })

  it('TC-CMP-REC-DEC-03: another user cannot answer the owner\u2019s request', async () => {
    mocks.auth.mockResolvedValueOnce({ user: { id: '22222222-2222-4222-8222-222222222222' } })
    expect((await answer('started')).status).toBe(409)
    expect(mocks.db.tables.companion_recording_requests[0].status).toBe('pending')
  })

  it('TC-CMP-REC-DEC-04: rejects an unknown decision', async () => {
    expect((await answer('recording')).status).toBe(400)
  })
})
