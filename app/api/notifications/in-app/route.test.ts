import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockLimit = vi.fn()
const mockOrder = vi.fn(() => ({ limit: mockLimit }))
const mockEqStatus = vi.fn(() => ({ order: mockOrder }))
const mockEqChannel = vi.fn(() => ({ eq: mockEqStatus }))
const mockEqUser = vi.fn(() => ({ eq: mockEqChannel }))
const mockSelect = vi.fn(() => ({ eq: mockEqUser }))

const mockUpdateSelect = vi.fn()
const mockUpdateEqChannel = vi.fn(() => ({ select: mockUpdateSelect }))
const mockUpdateEqUser = vi.fn(() => ({ eq: mockUpdateEqChannel }))
const mockUpdateEqId = vi.fn(() => ({ eq: mockUpdateEqUser }))
const mockUpdate = vi.fn(() => ({ eq: mockUpdateEqId }))

const mockFrom = vi.fn((table: string) => {
  if (table !== 'notification_queue') throw new Error(`unexpected table ${table}`)
  return {
    select: mockSelect,
    update: mockUpdate,
  }
})

const mockSupabase = {
  auth: { getUser: mockGetUser },
  from: mockFrom,
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))

import { GET, PATCH } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockLimit.mockResolvedValue({
    data: [{ id: 'notif-1', title: 'Reminder', body: 'Starts in 10 minutes', status: 'sent' }],
    error: null,
  })
  mockUpdateSelect.mockResolvedValue({
    data: [{ id: 'notif-1', status: 'read' }],
    error: null,
  })
})

describe('notifications in-app routes', () => {
  it('TC-NOTIF-INAPP-API-01: GET requires auth', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null })

    const res = await GET()
    expect(res.status).toBe(401)
  })

  it('TC-NOTIF-INAPP-API-02: GET returns unread in-app notifications', async () => {
    const res = await GET()

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.notifications).toHaveLength(1)
    expect(mockEqStatus).toHaveBeenCalledWith('status', 'sent')
  })

  it('TC-NOTIF-INAPP-API-03: PATCH marks an in-app notification as read', async () => {
    const res = await PATCH(new Request('http://localhost/api/notifications/in-app', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'notif-1', status: 'read' }),
    }))

    expect(res.status).toBe(200)
    expect(mockUpdate).toHaveBeenCalledWith({ status: 'read' })
  })
})
