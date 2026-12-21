import { beforeEach, describe, expect, it, vi } from 'vitest'

const authenticateRequestMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticateRequestMock }))

import { GET } from './route'

describe('GET /api/unified/calendars', () => {
  beforeEach(() => vi.clearAllMocks())

  it('uses bearer-capable auth and returns provider-aware writable calendars', async () => {
    const rows = [{
      id: 'row-1',
      connection_id: 'connection-1',
      external_id: 'primary',
      context_code: 'primary',
      name: 'School',
      color: '#4285f4',
      is_primary: true,
      is_read_only: false,
      sync_enabled: true,
      is_write_default: true,
      use_for_availability: true,
      calendar_integrations: { provider: 'google', status: 'active', last_sync_at: '2026-07-14T12:00:00Z' },
    }]
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(async () => ({ data: rows, error: null })),
    }
    const supabase = { from: vi.fn(() => chain) }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })
    const request = new Request('http://localhost/api/unified/calendars', {
      headers: { Authorization: 'Bearer extension-token' },
    })

    const response = await GET(request)
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(authenticateRequestMock).toHaveBeenCalledWith(request)
    expect(body.calendars).toEqual([expect.objectContaining({
      id: 'row-1',
      provider: 'google',
      writable: true,
      syncEnabled: true,
      isWriteDefault: true,
      useForAvailability: true,
      connectionStatus: 'active',
    })])
  })

  it('does not advertise Canvas or Apple calendars as writable targets', async () => {
    const rows = [
      {
        id: 'canvas-row', connection_id: 'canvas-connection', external_id: 'course_1', context_code: 'course_1',
        name: 'BIO 101', color: null, is_primary: false, is_read_only: false, sync_enabled: true,
        calendar_integrations: { provider: 'canvas', status: 'active', last_sync_at: null },
      },
      {
        id: 'apple-row', connection_id: 'apple-connection', external_id: 'apple-1', context_code: null,
        name: 'Apple Calendar', color: null, is_primary: true, is_read_only: false, sync_enabled: true,
        calendar_integrations: { provider: 'apple', status: 'active', last_sync_at: null },
      },
    ]
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(async () => ({ data: rows, error: null })),
    }
    authenticateRequestMock.mockResolvedValue({
      supabase: { from: vi.fn(() => chain) },
      user: { id: 'user-1' },
      authMode: 'bearer',
    })

    const response = await GET(new Request('http://localhost/api/unified/calendars'))
    const body = await response.json()

    expect(body.calendars).toHaveLength(2)
    expect(body.calendars.every((calendar: { writable: boolean }) => calendar.writable === false)).toBe(true)
  })
})
