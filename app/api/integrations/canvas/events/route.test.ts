import { beforeEach, describe, expect, it, vi } from 'vitest'
const { auth, service, listEvents, getProfile } = vi.hoisted(() => ({ auth: vi.fn(), service: vi.fn(), listEvents: vi.fn(), getProfile: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: auth }))
vi.mock('@/lib/integrations/canvas', () => ({ CanvasService: service }))
import { GET } from './route'
import { GET as PROFILE } from '../profile/route'

function setup(status = 'active') {
  const query: any = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { status, canvas_access_token: 'secret', canvas_domain: 'canvas.example.edu' }, error: null }) }
  auth.mockResolvedValue({ user: { id: 'u' }, supabase: { from: () => query } })
}
beforeEach(() => { vi.resetAllMocks(); service.mockResolvedValue({ listEvents, getProfile }); setup() })

describe('Canvas read routes', () => {
  it.each([GET, PROFILE])('does not contact Canvas using a revoked connection', async handler => {
    setup('revoked')
    const response = await handler(new Request('https://scholarcal.com/api/integrations/canvas/events'))
    expect(response.status).toBe(401)
    expect((await response.json()).code).toBe('CANVAS_RECONNECT_REQUIRED')
    expect(service).not.toHaveBeenCalled()
  })
  it('returns a handled response for the observed Canvas 406 instead of an uncaught 500', async () => {
    listEvents.mockRejectedValue(new Error('CANVAS_API_ERROR:406'))
    const response = await GET(new Request('https://scholarcal.com/api/integrations/canvas/events'))
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ code: 'CANVAS_UPSTREAM_UNAVAILABLE' })
  })
  it('asks for reconnection when the provider token expires', async () => {
    getProfile.mockRejectedValue(new Error('CANVAS_AUTH_EXPIRED'))
    const response = await PROFILE(new Request('https://scholarcal.com/api/integrations/canvas/profile'))
    expect(response.status).toBe(401)
    expect((await response.json()).error).toContain('renewed')
  })
  it('keeps active connections working', async () => {
    listEvents.mockResolvedValue([{ id: 'event-1' }])
    const response = await GET(new Request('https://scholarcal.com/api/integrations/canvas/events?startDate=2026-09-01&endDate=2026-10-01'))
    expect(response.status).toBe(200)
    expect(listEvents).toHaveBeenCalledWith('2026-09-01', '2026-10-01')
  })
})
