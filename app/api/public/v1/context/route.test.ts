import { beforeEach, describe, expect, it, vi } from 'vitest'

const validateKey = vi.hoisted(() => vi.fn())
const requireScope = vi.hoisted(() => vi.fn())
const load = vi.hoisted(() => vi.fn())
const db = vi.hoisted(() => ({ from: vi.fn() }))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: validateKey,
  requireScope,
}))
vi.mock('@/lib/planning/personalContext', () => ({
  PersonalPlanningContextService: class {
    load = load
  },
}))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  validateKey.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  requireScope.mockReturnValue(true)
  load.mockResolvedValue({ timezone: 'America/Jamaica', free_windows: [] })
})

describe('GET /api/public/v1/context', () => {
  it('requires a valid API key', async () => {
    validateKey.mockResolvedValue(null)
    const response = await GET(new Request('https://scholarcal.com/api/public/v1/context'))
    expect(response.status).toBe(401)
    expect(load).not.toHaveBeenCalled()
  })

  it('requires agent:read', async () => {
    requireScope.mockReturnValue(false)
    const response = await GET(new Request('https://scholarcal.com/api/public/v1/context', {
      headers: { Authorization: 'Bearer sc-test' },
    }))
    expect(response.status).toBe(403)
  })

  it('rejects ranges over 31 days', async () => {
    const response = await GET(new Request(
      'https://scholarcal.com/api/public/v1/context?start=2026-07-01T00:00:00.000Z&end=2026-09-01T00:00:00.000Z',
      { headers: { Authorization: 'Bearer sc-test' } },
    ))
    expect(response.status).toBe(400)
    expect(load).not.toHaveBeenCalled()
  })

  it('returns only the planning view from the owner-scoped service', async () => {
    const response = await GET(new Request(
      'https://scholarcal.com/api/public/v1/context?start=2026-07-22T00:00:00.000Z&end=2026-07-24T00:00:00.000Z&query=homework',
      { headers: { Authorization: 'Bearer sc-test' } },
    ))
    expect(response.status).toBe(200)
    expect(load).toHaveBeenCalledWith('user-1', expect.objectContaining({ query: 'homework' }))
    expect(await response.json()).toEqual({
      success: true,
      data: { timezone: 'America/Jamaica', free_windows: [] },
    })
  })

  it('fails closed when context is incomplete', async () => {
    load.mockRejectedValue(new Error('tasks unavailable'))
    const response = await GET(new Request('https://scholarcal.com/api/public/v1/context', {
      headers: { Authorization: 'Bearer sc-test' },
    }))
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ code: 'PLANNING_CONTEXT_UNAVAILABLE' })
  })

  it('passes an explicit day_start/day_end window to the service', async () => {
    const response = await GET(new Request(
      'https://scholarcal.com/api/public/v1/context?start=2026-07-22T00:00:00.000Z&end=2026-07-24T00:00:00.000Z&day_start=8&day_end=25',
      { headers: { Authorization: 'Bearer sc-test' } },
    ))
    expect(response.status).toBe(200)
    expect(load).toHaveBeenCalledWith('user-1', expect.objectContaining({ dayStartHour: 8, dayEndHour: 25 }))
  })

  it('omits the window override by default so saved working hours apply', async () => {
    await GET(new Request('https://scholarcal.com/api/public/v1/context', { headers: { Authorization: 'Bearer sc-test' } }))
    expect(load.mock.calls[0][1]).not.toHaveProperty('dayStartHour')
  })

  it('rejects a half-specified, inverted, or over-long window', async () => {
    for (const query of ['day_start=8', 'day_start=10&day_end=9', 'day_start=0&day_end=30', 'day_start=x&day_end=9']) {
      const response = await GET(new Request(`https://scholarcal.com/api/public/v1/context?${query}`, {
        headers: { Authorization: 'Bearer sc-test' },
      }))
      expect(response.status).toBe(400)
    }
    expect(load).not.toHaveBeenCalled()
  })
})
