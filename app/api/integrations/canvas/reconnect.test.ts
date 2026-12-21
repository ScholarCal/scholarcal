import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from './token/route'
import { GET } from './oauth/callback/route'

const { db, sync } = vi.hoisted(() => ({
  db: { from: vi.fn().mockReturnThis(), upsert: vi.fn() },
  sync: vi.fn(),
}))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => ({ user: { id: 'owner' }, supabase: db }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))
vi.mock('@/lib/integrations/syncWorker', () => ({ runCanvasSync: sync }))
vi.mock('@/lib/integrations/canvasOAuth', async (original) => ({
  ...(await original<typeof import('@/lib/integrations/canvasOAuth')>()),
  verifyOAuthState: () => ({ userId: 'owner', domain: 'canvas.fau.edu' }),
  exchangeCanvasCode: async () => ({ access_token: 'oauth', refresh_token: 'refresh', expires_in: 3600 }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  db.upsert.mockResolvedValue({ error: null })
  sync.mockResolvedValue({ status: 'success' })
})

const token = 'a'.repeat(30)
const reconnect = () =>
  POST(
    new Request('https://example.org', {
      method: 'POST',
      body: JSON.stringify({ canvas_domain: 'canvas.fau.edu', canvas_access_token: token }),
    })
  )

it.each(['oauth', 'token'])('AST-044 reactivates the same Canvas row before %s sync', async (mode) => {
  const response =
    mode === 'token' ? await reconnect() : await GET(new Request('https://example.org?code=c&state=s'))
  expect(response.status).toBe(mode === 'token' ? 200 : 307)
  expect(db.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: 'canvas',
      user_id: 'owner',
      status: 'active',
      last_sync_error: null,
      last_sync_at: null,
      canvas_access_token: mode === 'token' ? token : null,
      access_token: mode === 'token' ? null : 'oauth',
      refresh_token: mode === 'token' ? null : 'refresh',
    }),
    { onConflict: 'user_id,provider' }
  )
  expect(db.upsert).toHaveBeenCalledBefore(sync)
  expect(sync).toHaveBeenCalledExactlyOnceWith(db, 'owner')
})

it('AST-044 does not report success for a rejected token', async () => {
  sync.mockResolvedValueOnce({ status: 'failed', error: 'Canvas token expired' })
  const response = await reconnect()
  expect(response.ok).toBe(false)
  expect(await response.text()).toContain('new one')
})
