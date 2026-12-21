import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockInsert = vi.fn()
const mockSupabase = {
  from: vi.fn(() => ({ insert: mockInsert })),
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockSupabase,
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.INTERNAL_API_KEY = 'test-key'
  mockInsert.mockResolvedValue({ data: null, error: null })
})

describe('POST /api/reminders/enqueue', () => {
  it('TC-REM-ENQ-01: rejects missing internal key', async () => {
    const req = new Request('http://localhost/api/reminders/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it('TC-REM-ENQ-02: validates payload then inserts queue row', async () => {
    const req = new Request('http://localhost/api/reminders/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-api-key': 'test-key' },
      body: JSON.stringify({
        user_id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9',
        entity_type: 'event',
        entity_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf',
        channel: 'push',
        title: 'Event starts soon',
        body: 'Starts in 10 minutes',
        scheduled_for: '2026-03-02T18:00:00.000Z',
        idempotency_key: 'evt-1-10m',
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(mockInsert).toHaveBeenCalled()
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({
      next_attempt_at: '2026-03-02T18:00:00.000Z',
      max_attempts: 5,
    }))
  })
})
