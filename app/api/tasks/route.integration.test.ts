import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockExpireStaleTasks = vi.fn()

// Query builder for the tasks list; records applied filters
let listedTasks: any[] = []
let capturedFilters: any[] = []

const mockFrom = vi.fn((table: string) => {
  const filters: any[] = []
  const builder: any = {
    select: vi.fn(() => builder),
    eq: vi.fn((c: string, v: any) => (filters.push(['eq', c, v]), builder)),
    in: vi.fn((c: string, v: any) => (filters.push(['in', c, v]), builder)),
    lte: vi.fn((c: string, v: any) => (filters.push(['lte', c, v]), builder)),
    gte: vi.fn((c: string, v: any) => (filters.push(['gte', c, v]), builder)),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    then: (resolve: any) => {
      capturedFilters = filters
      if (table !== 'tasks') return Promise.resolve({ data: [], error: null }).then(resolve)
      return Promise.resolve({ data: listedTasks, error: null }).then(resolve)
    },
  }
  return builder
})

const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }

vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))
vi.mock('@/lib/tasks/lifecycle', () => ({
  expireStaleTasks: (...args: unknown[]) => mockExpireStaleTasks(...args),
}))

import { GET } from './route'

const SIDEBAR_QUERY =
  'https://example.com/api/tasks?status=inbox,ready,scheduled,in_progress&limit=30&due_before=2026-08-10T12:00:00.000Z'

beforeEach(() => {
  vi.clearAllMocks()
  listedTasks = []
  capturedFilters = []
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockExpireStaleTasks.mockResolvedValue({ expired: 0 })
})

describe('GET /api/tasks', () => {
  it('TC-TR-01: runs the expiration sweep before listing', async () => {
    const res = await GET(new Request(SIDEBAR_QUERY))

    expect(res.status).toBe(200)
    expect(mockExpireStaleTasks).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
    )
  })

  it('TC-TR-02: a sweep failure never fails the read', async () => {
    mockExpireStaleTasks.mockRejectedValue(new Error('db hiccup'))
    listedTasks = [{ id: 't1' }]

    const res = await GET(new Request(SIDEBAR_QUERY))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.tasks).toHaveLength(1)
  })

  it('TC-TR-03: honors the new due_after param', async () => {
    await GET(
      new Request(
        'https://example.com/api/tasks?due_after=2026-07-04T12:00:00.000Z&status=ready',
      ),
    )

    expect(capturedFilters).toContainEqual(['gte', 'due_at', '2026-07-04T12:00:00.000Z'])
  })

  it('TC-TR-04: the sidebar query still filters by status and due_before', async () => {
    await GET(new Request(SIDEBAR_QUERY))

    expect(capturedFilters).toContainEqual([
      'in',
      'status',
      ['inbox', 'ready', 'scheduled', 'in_progress'],
    ])
    expect(capturedFilters).toContainEqual(['lte', 'due_at', '2026-08-10T12:00:00.000Z'])
  })

  it('TC-TR-05: unauthenticated → 401 and no sweep', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })

    const res = await GET(new Request(SIDEBAR_QUERY))

    expect(res.status).toBe(401)
    expect(mockExpireStaleTasks).not.toHaveBeenCalled()
  })
})
