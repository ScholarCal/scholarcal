import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { authenticateRequestMock, runCanvasSyncMock, createClientMock } = vi.hoisted(() => ({
  authenticateRequestMock: vi.fn(),
  runCanvasSyncMock: vi.fn(),
  createClientMock: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticateRequestMock }))
vi.mock('@/lib/integrations/syncWorker', () => ({ runCanvasSync: runCanvasSyncMock }))
vi.mock('@/lib/supabase/server', () => ({ createClient: createClientMock }))

import { POST } from './route'

const originalServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

describe('POST /api/integrations/canvas/sync extension auth', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
  })

  afterEach(() => {
    if (originalServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceKey
  })

  it('runs sync with the bearer-authenticated client and user', async () => {
    const supabase = { name: 'bearer-client' }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })
    runCanvasSyncMock.mockResolvedValue({ status: 'success', created: 2, updated: 1 })
    const request = new Request('http://localhost/api/integrations/canvas/sync', {
      method: 'POST',
      headers: { Authorization: 'Bearer extension-token' },
    })

    const response = await POST(request)
    expect(response.status).toBe(200)
    expect(authenticateRequestMock).toHaveBeenCalledWith(request)
    expect(runCanvasSyncMock).toHaveBeenCalledWith(supabase, 'user-1')
    expect(createClientMock).not.toHaveBeenCalled()
  })
})
