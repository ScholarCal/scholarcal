import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockFrom = vi.fn()
const mockSupabase = { from: mockFrom }
const mockIsMeetingsV1Enabled = vi.fn(() => true)
const mockPollMeetingsProviderBridge = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))
vi.mock('@/lib/meetings/featureFlags', () => ({
  isMeetingsV1Enabled: () => mockIsMeetingsV1Enabled(),
}))
vi.mock('@/lib/meetings/providerBridgePoller', () => ({
  pollMeetingsProviderBridge: (...args: any[]) => mockPollMeetingsProviderBridge(...args),
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockIsMeetingsV1Enabled.mockReturnValue(true)
})

describe('POST /api/meetings/provider/poll', () => {
  it('TC-MTG-POLL-01: returns 503 when meetings feature is disabled', async () => {
    mockIsMeetingsV1Enabled.mockReturnValue(false)

    const req = new Request('http://localhost/api/meetings/provider/poll', { method: 'POST', body: '{}' })
    const res = await POST(req)

    expect(res.status).toBe(503)
  })

  it('TC-MTG-POLL-02: polls pending meetings and returns counts', async () => {
    mockPollMeetingsProviderBridge.mockResolvedValue({ scanned: 2, updated: 1 })

    const req = new Request('http://localhost/api/meetings/provider/poll', { method: 'POST', body: '{}' })
    const res = await POST(req)

    expect(res.status).toBe(200)
    const payload = await res.json()
    expect(payload.data).toEqual({ scanned: 2, updated: 1 })
    expect(mockPollMeetingsProviderBridge).toHaveBeenCalledWith({ db: mockSupabase, limit: 25 })
  })

  it('TC-MTG-POLL-03: accepts explicit limit and caps extreme values', async () => {
    mockPollMeetingsProviderBridge.mockResolvedValue({ scanned: 0, updated: 0 })

    const req = new Request('http://localhost/api/meetings/provider/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit: 999 }),
    })
    const res = await POST(req)

    expect(res.status).toBe(200)
    expect(mockPollMeetingsProviderBridge).toHaveBeenCalledWith({ db: mockSupabase, limit: 100 })
  })
})
