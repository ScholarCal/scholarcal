import { afterEach, expect, it, vi } from 'vitest'
import { POST } from './route'

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  google: vi.fn(),
  microsoft: vi.fn(),
  canvas: vi.fn(),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.admin }))
vi.mock('@/lib/integrations/googleSyncWorker', () => ({ runGoogleSync: mocks.google }))
vi.mock('@/lib/integrations/microsoftSyncWorker', () => ({ runMicrosoftSync: mocks.microsoft }))
vi.mock('@/lib/integrations/syncWorker', () => ({ runCanvasSync: mocks.canvas }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})
const request = () =>
  new Request('https://example.org', {
    method: 'POST',
    headers: { 'x-internal-api-key': 'secret' },
    body: JSON.stringify({ integrationId: 'i', userId: 'wrong' }),
  })

it('AST-043 rejects unknown callers before opening admin access', async () => {
  expect((await POST(request())).status).toBe(401)
  expect(mocks.admin).not.toHaveBeenCalled()
})
it.each(['canvas', 'google', 'microsoft', null] as const)(
  'AST-043 dispatches active %s only for the database owner',
  async (provider) => {
    vi.stubEnv('CRON_SECRET', 'secret')
    const db = {
      from: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: async () => ({ data: provider && { provider, user_id: 'owner' } }),
    }
    mocks.admin.mockReturnValue(db)
    if (provider) mocks[provider].mockResolvedValue({ status: 'success' })
    expect((await POST(request())).status).toBe(provider ? 200 : 204)
    expect(db.eq).toHaveBeenCalledWith('status', 'active')
    expect(db.eq).toHaveBeenCalledWith('id', 'i')
    for (const key of ['canvas', 'google', 'microsoft'] as const) {
      if (key === provider) expect(mocks[key]).toHaveBeenCalledWith(db, 'owner')
      else expect(mocks[key]).not.toHaveBeenCalled()
    }
  }
)
