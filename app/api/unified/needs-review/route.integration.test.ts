import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'

const mockedCreateClient = vi.mocked(createClient)

type NeedsReviewRow = {
  id: string
  title: string
  description: string | null
  start_time: string
  end_time: string
  status: string
  updated_at: string | null
}

type NeedsReviewRowInput = NeedsReviewRow | null | undefined | Record<string, unknown>

function makeRequest(params: Record<string, string> = {}): Request {
  const url = new URL('http://localhost/api/unified/needs-review')
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v)
  }
  return new Request(url.toString())
}

function sampleNeedsReview(overrides: Partial<NeedsReviewRow> = {}): NeedsReviewRow {
  return {
    id: 'evt-1',
    title: 'Reschedule dentist',
    description: null,
    start_time: '2026-03-01T15:00:00Z',
    end_time: '2026-03-01T16:00:00Z',
    status: 'needs_review',
    updated_at: '2026-03-01T10:00:00Z',
    ...overrides,
  }
}

function createSupabaseMock(options: {
  userId?: string | null
  count?: number | string | bigint | null
  rows?: NeedsReviewRowInput[] | null | unknown
  countError?: string | null
  listError?: string | null
  authError?: string | null
}) {
  const {
    userId = 'user-1',
    count = 0,
    rows = [],
    countError = null,
    listError = null,
    authError = null,
  } = options

  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: userId ? { id: userId } : null },
      error: authError ? { message: authError } : null,
    })),
  }

  const userEventsLimitSpy = vi.fn()
  const userEventQueries: Array<{
    selectColumns: string | null
    selectOptions: { head?: boolean } | undefined
    eqCalls: Array<[string, unknown]>
    orderCalls: Array<[string, { ascending: boolean; nullsFirst?: boolean } | undefined]>
  }> = []

  const from = vi.fn((table: string) => {
    if (table !== 'user_events') {
      const b: any = {
        select: vi.fn(() => b),
        eq: vi.fn(() => b),
        then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
      }
      return b
    }

    let isCountQuery = false
    const queryTrace = {
      selectColumns: null as string | null,
      selectOptions: undefined as { head?: boolean } | undefined,
      eqCalls: [] as Array<[string, unknown]>,
      orderCalls: [] as Array<[string, { ascending: boolean; nullsFirst?: boolean } | undefined]>,
    }
    userEventQueries.push(queryTrace)

    const b: any = {
      select: vi.fn((columns: string, selectOptions?: { head?: boolean }) => {
        queryTrace.selectColumns = columns
        queryTrace.selectOptions = selectOptions
        isCountQuery = Boolean(selectOptions?.head)
        return b
      }),
      eq: vi.fn((column: string, value: unknown) => {
        queryTrace.eqCalls.push([column, value])
        return b
      }),
      order: vi.fn((column: string, orderOptions?: { ascending: boolean; nullsFirst?: boolean }) => {
        queryTrace.orderCalls.push([column, orderOptions])
        return b
      }),
      limit: vi.fn((value: number) => {
        userEventsLimitSpy(value)
        return b
      }),
      then: (resolve: any) => {
        if (isCountQuery) {
          return Promise.resolve({
            data: null,
            count: countError ? null : count,
            error: countError ? { message: countError } : null,
          }).then(resolve)
        }

        return Promise.resolve({
          data: listError ? null : rows,
          error: listError ? { message: listError } : null,
        }).then(resolve)
      },
    }

    return b
  })

  return { supabase: { auth, from }, userEventsLimitSpy, userEventQueries }
}

describe('GET /api/unified/needs-review', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('TC-NR-01: returns 401 when not authenticated', async () => {
    const { supabase } = createSupabaseMock({ userId: null })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
  })

  it('TC-NR-02: view=count returns count contract', async () => {
    const { supabase } = createSupabaseMock({ count: 3 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count' }))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ count: 3 })
  })

  it('TC-NR-02b: view=count payload does not include list/items aliases', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-hidden' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count', limit: '200' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body).toEqual({ count: 1 })
    expect(body.items).toBeUndefined()
    expect(body.list).toBeUndefined()
  })

  it('TC-NR-03: view=list returns count + list contract', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-2', updated_at: '2026-03-01T12:00:00Z' }),
      sampleNeedsReview({ id: 'evt-1', updated_at: '2026-03-01T10:00:00Z' }),
    ]
    const { supabase } = createSupabaseMock({ count: 2, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(2)
    expect(body.items).toHaveLength(2)
    expect(body.list).toHaveLength(2)
    expect(body.items.map((item: any) => item.id)).toEqual(['evt-2', 'evt-1'])
    expect(body.list.map((item: any) => item.id)).toEqual(['evt-2', 'evt-1'])
  })

  it('TC-NR-03b: list contract returns deterministic order by updated_at desc then id desc', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-a', updated_at: '2026-03-01T10:00:00Z' }),
      sampleNeedsReview({ id: 'evt-c', updated_at: '2026-03-01T12:00:00Z' }),
      sampleNeedsReview({ id: 'evt-b', updated_at: '2026-03-01T12:00:00Z' }),
      sampleNeedsReview({ id: 'evt-d', updated_at: null }),
    ]
    const { supabase } = createSupabaseMock({ count: 4, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '4' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items.map((item: any) => item.id)).toEqual(['evt-c', 'evt-b', 'evt-a', 'evt-d'])
    expect(body.list.map((item: any) => item.id)).toEqual(['evt-c', 'evt-b', 'evt-a', 'evt-d'])
  })

  it('TC-NR-03c: list contract tie-breaker uses deterministic case-sensitive id ordering', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-a', updated_at: null }),
      sampleNeedsReview({ id: 'evt-B', updated_at: null }),
      sampleNeedsReview({ id: 'evt-c', updated_at: null }),
    ]
    const { supabase } = createSupabaseMock({ count: 3, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '3' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items.map((item: any) => item.id)).toEqual(['evt-c', 'evt-a', 'evt-B'])
    expect(body.list.map((item: any) => item.id)).toEqual(['evt-c', 'evt-a', 'evt-B'])
  })

  it('TC-NR-03d: list contract de-duplicates duplicate ids while preserving deterministic order', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-z', updated_at: '2026-03-01T12:00:00Z' }),
      sampleNeedsReview({ id: 'evt-z', updated_at: '2026-03-01T12:00:00Z', title: 'Duplicate row' }),
      sampleNeedsReview({ id: 'evt-a', updated_at: '2026-03-01T11:00:00Z' }),
    ]
    const { supabase } = createSupabaseMock({ count: 3, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '3' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items.map((item: any) => item.id)).toEqual(['evt-z', 'evt-a'])
    expect(body.list.map((item: any) => item.id)).toEqual(['evt-z', 'evt-a'])
    expect(body.count).toBe(3)
  })

  it('TC-NR-04: count+list queries enforce needs_review filters and list ordering contract', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-contract' })]
    const { supabase, userEventQueries } = createSupabaseMock({ count: 4, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '1' }))
    expect(res.status).toBe(200)

    expect(userEventQueries).toHaveLength(2)

    const [countQuery, listQuery] = userEventQueries

    expect(countQuery.selectColumns).toBe('id')
    expect(countQuery.selectOptions).toEqual({ count: 'exact', head: true } as any)
    expect(countQuery.eqCalls).toEqual([
      ['user_id', 'user-1'],
      ['status', 'needs_review'],
    ])

    expect(listQuery.selectColumns).toBe('id, title, description, start_time, end_time, status, updated_at')
    expect(listQuery.eqCalls).toEqual([
      ['user_id', 'user-1'],
      ['status', 'needs_review'],
    ])
    expect(listQuery.orderCalls).toEqual([
      ['updated_at', { ascending: false, nullsFirst: false }],
      ['id', { ascending: false, nullsFirst: false }],
    ])
  })

  it('TC-NR-05: returns 400 for invalid view', async () => {
    const { supabase } = createSupabaseMock({ count: 1 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'badge' }))
    expect(res.status).toBe(400)
  })

  it('TC-NR-05e: invalid view short-circuits before any user_events query', async () => {
    const { supabase, userEventQueries, userEventsLimitSpy } = createSupabaseMock({ count: 1 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'badge', limit: '999' }))
    expect(res.status).toBe(400)

    expect(userEventQueries).toHaveLength(0)
    expect(userEventsLimitSpy).not.toHaveBeenCalled()
  })

  it('TC-NR-05b: view parsing is trim+case-insensitive for count/list contracts', async () => {
    const countRes = createSupabaseMock({ count: 6 })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: '  COUNT  ' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: 6 })

    const rows = [sampleNeedsReview({ id: 'evt-view-normalized' })]
    const listRes = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: '  LiSt  ' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-view-normalized')
  })

  it('TC-NR-05c: view=items aliases to list contract', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-items-alias' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'items' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-items-alias')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-05c2: view=item singular alias maps to list contract', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-item-alias' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'item' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-item-alias')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-05c2b: view=lists plural alias maps to list contract', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-lists-alias' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: '  LiStS  ' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-lists-alias')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-05c3: view=item alias is trim+case-insensitive', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-item-normalized' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: '  iTeM  ' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-item-normalized')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-05f: view=counts alias maps to count contract', async () => {
    const { supabase } = createSupabaseMock({ count: 4 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: '  CoUnTs  ' }))
    expect(res.status).toBe(200)

    await expect(res.json()).resolves.toEqual({ count: 4 })
  })

  it('TC-NR-05d: view=items alias is trim+case-insensitive', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-items-normalized' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: '  ItEmS  ' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-items-normalized')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-05d: view parser trims + lowercases items alias before mapping to list', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-items-alias-normalized' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: '  ItEmS  ' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-items-alias-normalized')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-06: returns 500 when count query fails', async () => {
    const { supabase } = createSupabaseMock({ countError: 'boom-count' })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count' }))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Failed to query needs_review count')
  })

  it('TC-NR-07: returns 500 when list query fails', async () => {
    const { supabase } = createSupabaseMock({ listError: 'boom-list' })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Failed to query needs_review list')
  })

  it('TC-NR-22: hides count query error detail in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'

    try {
      const { supabase } = createSupabaseMock({ countError: 'boom-count' })
      mockedCreateClient.mockResolvedValue(supabase as any)

      const res = await GET(makeRequest({ view: 'count' }))
      expect(res.status).toBe(500)

      const body = await res.json()
      expect(body.error).toBe('Failed to query needs_review count')
      expect(body.detail).toBeUndefined()
    } finally {
      process.env.NODE_ENV = prevNodeEnv
    }
  })

  it('TC-NR-23: hides list query error detail in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'

    try {
      const { supabase } = createSupabaseMock({ listError: 'boom-list' })
      mockedCreateClient.mockResolvedValue(supabase as any)

      const res = await GET(makeRequest({ view: 'list' }))
      expect(res.status).toBe(500)

      const body = await res.json()
      expect(body.error).toBe('Failed to query needs_review list')
      expect(body.detail).toBeUndefined()
    } finally {
      process.env.NODE_ENV = prevNodeEnv
    }
  })

  it('TC-NR-08: default view behaves as list and returns count + items', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-default' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest())
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body).toEqual({
      count: 1,
      items: [
        {
          id: 'evt-default',
          title: 'Reschedule dentist',
          description: null,
          start_time: '2026-03-01T15:00:00Z',
          end_time: '2026-03-01T16:00:00Z',
          status: 'needs_review',
          updated_at: '2026-03-01T10:00:00Z',
        },
      ],
      list: [
        {
          id: 'evt-default',
          title: 'Reschedule dentist',
          description: null,
          start_time: '2026-03-01T15:00:00Z',
          end_time: '2026-03-01T16:00:00Z',
          status: 'needs_review',
          updated_at: '2026-03-01T10:00:00Z',
        },
      ],
    })
  })

  it('TC-NR-09: clamps list limit to max 200 and falls back to 50 for invalid limit', async () => {
    const rows = [sampleNeedsReview()]

    const overMax = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValueOnce(overMax.supabase as any)

    const overMaxRes = await GET(makeRequest({ view: 'list', limit: '1000' }))
    expect(overMaxRes.status).toBe(200)
    expect(overMax.userEventsLimitSpy).toHaveBeenCalledWith(200)

    const invalid = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValueOnce(invalid.supabase as any)

    const invalidRes = await GET(makeRequest({ view: 'list', limit: '-3' }))
    expect(invalidRes.status).toBe(200)
    expect(invalid.userEventsLimitSpy).toHaveBeenCalledWith(50)
  })

  it('TC-NR-09c: clamps absurdly large integer limit values to API max 200', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-huge-limit' })]

    const huge = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValueOnce(huge.supabase as any)

    const hugeRes = await GET(
      makeRequest({
        view: 'list',
        limit:
          '9999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999',
      })
    )

    expect(hugeRes.status).toBe(200)
    expect(huge.userEventsLimitSpy).toHaveBeenCalledWith(200)
  })

  it('TC-NR-09b: list contract enforces API limit even when query unexpectedly returns extra rows', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-overflow-3', updated_at: '2026-03-01T12:00:00Z' }),
      sampleNeedsReview({ id: 'evt-overflow-2', updated_at: '2026-03-01T11:00:00Z' }),
      sampleNeedsReview({ id: 'evt-overflow-1', updated_at: '2026-03-01T10:00:00Z' }),
    ]

    const { supabase } = createSupabaseMock({ count: 3, rows })
    mockedCreateClient.mockResolvedValueOnce(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '1' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items.map((item: any) => item.id)).toEqual(['evt-overflow-3'])
    expect(body.list).toEqual(body.items)
    expect(body.count).toBe(3)
  })

  it('TC-NR-16: rejects non-integer limit values and falls back to 50', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-non-int-limit' })]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '1.5' }))
    expect(res.status).toBe(200)

    expect(userEventsLimitSpy).toHaveBeenCalledWith(50)
  })

  it('TC-NR-10: trims view query param and accepts case-insensitive values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-trim' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: ' LiSt ' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items[0].id).toBe('evt-trim')
  })

  it('TC-NR-17: treats blank view as default list contract', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-blank-view' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: '   ' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-blank-view')
  })

  it('TC-NR-11: list contract excludes rows that are not truly needs_review status', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-valid-status', status: 'needs_review' }),
      sampleNeedsReview({ id: 'evt-bad-status', status: 'confirmed' }),
    ]
    const { supabase } = createSupabaseMock({ count: 2, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-valid-status')
    expect(body.items[0].status).toBe('needs_review')
  })

  it('TC-NR-12: returns 401 when auth provider returns an error', async () => {
    const { supabase } = createSupabaseMock({ authError: 'token expired' })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(401)

    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' })
  })

  it('TC-NR-13: list contract falls back count to returned item length when count is null', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-count-fallback' })]
    const { supabase } = createSupabaseMock({ count: null, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-count-fallback')
  })

  it('TC-NR-13b: list count fallback uses normalized unique row count before limit truncation', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-count-fallback-a', updated_at: '2026-03-01T12:00:00Z' }),
      sampleNeedsReview({ id: 'evt-count-fallback-b', updated_at: '2026-03-01T11:00:00Z' }),
      sampleNeedsReview({ id: 'evt-count-fallback-c', updated_at: '2026-03-01T10:00:00Z' }),
    ]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: null, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '1' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(userEventsLimitSpy).toHaveBeenCalledWith(1)
    expect(body.items).toHaveLength(1)
    expect(body.count).toBe(3)
  })

  it('TC-NR-14: view=count normalizes null count to zero', async () => {
    const { supabase } = createSupabaseMock({ count: null })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count' }))
    expect(res.status).toBe(200)

    await expect(res.json()).resolves.toEqual({ count: 0 })
  })

  it('TC-NR-15: list preserves total count when limit truncates items', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-limited' })]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: 3, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '1' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(userEventsLimitSpy).toHaveBeenCalledWith(1)
    expect(body.count).toBe(3)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-limited')
  })

  it('TC-NR-18: view=count executes count-only contract (no list query)', async () => {
    const { supabase, userEventQueries, userEventsLimitSpy } = createSupabaseMock({ count: 7 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count' }))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ count: 7 })

    expect(userEventQueries).toHaveLength(1)
    expect(userEventsLimitSpy).not.toHaveBeenCalled()

    const [countQuery] = userEventQueries
    expect(countQuery.selectColumns).toBe('id')
    expect(countQuery.selectOptions).toEqual({ count: 'exact', head: true } as any)
    expect(countQuery.eqCalls).toEqual([
      ['user_id', 'user-1'],
      ['status', 'needs_review'],
    ])
    expect(countQuery.orderCalls).toEqual([])
  })

  it('TC-NR-18b: view=count ignores limit and never builds list query path', async () => {
    const { supabase, userEventQueries, userEventsLimitSpy } = createSupabaseMock({ count: 9 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count', limit: '1' }))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ count: 9 })

    expect(userEventQueries).toHaveLength(1)
    expect(userEventsLimitSpy).not.toHaveBeenCalled()
  })

  it('TC-NR-19: trims list limit query value before parsing', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-limit-trim' })]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: ' 25 ' }))
    expect(res.status).toBe(200)

    expect(userEventsLimitSpy).toHaveBeenCalledWith(25)
  })

  it('TC-NR-39: list limit parser accepts leading-plus integers', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-limit-plus' })]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '+25' }))
    expect(res.status).toBe(200)

    expect(userEventsLimitSpy).toHaveBeenCalledWith(25)
  })

  it('TC-NR-20: list defaults limit to 50 when limit is omitted', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-default-limit' })]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    expect(userEventsLimitSpy).toHaveBeenCalledWith(50)
  })

  it('TC-NR-21: list falls back to 50 when limit is blank after trimming', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-blank-limit' })]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '   ' }))
    expect(res.status).toBe(200)

    expect(userEventsLimitSpy).toHaveBeenCalledWith(50)
  })

  it('TC-NR-21b: list falls back to 50 when limit is zero (including leading plus)', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-zero-limit' })]
    const { supabase, userEventsLimitSpy } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '+0' }))
    expect(res.status).toBe(200)

    expect(userEventsLimitSpy).toHaveBeenCalledWith(50)
  })

  it('TC-NR-24: list falls back count to item length when count is non-finite', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-non-finite-count' })]
    const { supabase } = createSupabaseMock({ count: Number.NaN, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-non-finite-count')
  })

  it('TC-NR-24b: contracts handle non-numeric-string count values with safe fallbacks', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-invalid-string-count' })]

    const countRes = createSupabaseMock({ count: 'abc' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: 0 })

    const listRes = createSupabaseMock({ count: 'abc', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-invalid-string-count')
  })

  it('TC-NR-27: list count never under-reports returned item count', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-count-floor' })]
    const { supabase } = createSupabaseMock({ count: 0, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.list).toHaveLength(1)
  })

  it('TC-NR-28: view=count normalizes negative count values to zero', async () => {
    const { supabase } = createSupabaseMock({ count: -5 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count' }))
    expect(res.status).toBe(200)

    await expect(res.json()).resolves.toEqual({ count: 0 })
  })

  it('TC-NR-30: count contract normalizes non-integer count values to integers', async () => {
    const { supabase } = createSupabaseMock({ count: 3.9 })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count' }))
    expect(res.status).toBe(200)

    await expect(res.json()).resolves.toEqual({ count: 3 })
  })

  it('TC-NR-31: count+list contracts normalize numeric-string count values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-string-count' })]
    const countRes = createSupabaseMock({ count: '5' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: 5 })

    const listRes = createSupabaseMock({ count: '5', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(5)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-string-count')
  })

  it('TC-NR-32: list contract truncates decimal numeric-string count values', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-decimal-string-1' }),
      sampleNeedsReview({ id: 'evt-decimal-string-2' }),
    ]
    const { supabase } = createSupabaseMock({ count: ' 3.9 ', rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(3)
    expect(body.items).toHaveLength(2)
  })

  it('TC-NR-35: count+list contracts clamp oversized integer-string count values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-large-count' })]
    const oversized = '999999999999999999999999999'

    const countRes = createSupabaseMock({ count: oversized })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: Number.MAX_SAFE_INTEGER })

    const listRes = createSupabaseMock({ count: oversized, rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(Number.MAX_SAFE_INTEGER)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-large-count')
  })

  it('TC-NR-29: list returns empty list+items with zero count when no rows are returned', async () => {
    const { supabase } = createSupabaseMock({ count: 0, rows: [] })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    await expect(res.json()).resolves.toEqual({
      count: 0,
      items: [],
      list: [],
    })
  })

  it('TC-NR-25: returns 500 with detail when createClient throws in non-production', async () => {
    mockedCreateClient.mockRejectedValue(new Error('supabase init failed'))

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(500)

    const body = await res.json()
    expect(body.error).toBe('Failed to fetch needs_review items')
    expect(body.detail).toBe('supabase init failed')
  })

  it('TC-NR-26: hides unhandled error detail in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'

    try {
      mockedCreateClient.mockRejectedValue(new Error('supabase init failed'))

      const res = await GET(makeRequest({ view: 'list' }))
      expect(res.status).toBe(500)

      const body = await res.json()
      expect(body.error).toBe('Failed to fetch needs_review items')
      expect(body.detail).toBeUndefined()
    } finally {
      process.env.NODE_ENV = prevNodeEnv
    }
  })

  it('TC-NR-33: count+list contracts normalize bigint count values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-bigint-count' })]

    const countRes = createSupabaseMock({ count: 8n as unknown as number })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: 8 })

    const listRes = createSupabaseMock({ count: 8n as unknown as number, rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(8)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-bigint-count')
  })

  it('TC-NR-33b: count+list contracts clamp oversized bigint count values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-bigint-clamped-count' })]
    const oversizedBigInt = BigInt(Number.MAX_SAFE_INTEGER) + 9n

    const countRes = createSupabaseMock({ count: oversizedBigInt })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: Number.MAX_SAFE_INTEGER })

    const listRes = createSupabaseMock({ count: oversizedBigInt, rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(Number.MAX_SAFE_INTEGER)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-bigint-clamped-count')
  })

  it('TC-NR-34: count+list contracts normalize exponential numeric-string count values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-exp-count' })]

    const countRes = createSupabaseMock({ count: '1e2' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: 100 })

    const listRes = createSupabaseMock({ count: '1e2', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(100)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-exp-count')
  })

  it('TC-NR-35: list short-circuits when count query fails (no list query execution)', async () => {
    const { supabase, userEventQueries, userEventsLimitSpy } = createSupabaseMock({
      countError: 'boom-count',
      rows: [sampleNeedsReview({ id: 'evt-should-not-load' })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list', limit: '1' }))
    expect(res.status).toBe(500)

    const body = await res.json()
    expect(body.error).toBe('Failed to query needs_review count')

    expect(userEventQueries).toHaveLength(1)
    expect(userEventsLimitSpy).not.toHaveBeenCalled()
  })

  it('TC-NR-36: count+list clamp oversized count values to MAX_SAFE_INTEGER', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-max-safe' })]
    const oversized = Number.MAX_SAFE_INTEGER + 1000

    const countRes = createSupabaseMock({ count: oversized })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: Number.MAX_SAFE_INTEGER })

    const listRes = createSupabaseMock({ count: oversized, rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(Number.MAX_SAFE_INTEGER)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-max-safe')
  })

  it('TC-NR-41: count+list clamp non-finite number count values to MAX_SAFE_INTEGER', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-infinite-number-count' })]

    const countRes = createSupabaseMock({ count: Number.POSITIVE_INFINITY })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: Number.MAX_SAFE_INTEGER })

    const listRes = createSupabaseMock({ count: Number.POSITIVE_INFINITY, rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(Number.MAX_SAFE_INTEGER)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-infinite-number-count')
  })

  it('TC-NR-42: count+list clamp non-finite numeric-string count values to MAX_SAFE_INTEGER', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-infinite-string-count' })]

    const countRes = createSupabaseMock({ count: '1e309' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: Number.MAX_SAFE_INTEGER })

    const listRes = createSupabaseMock({ count: '1e309', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(Number.MAX_SAFE_INTEGER)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-infinite-string-count')
  })

  it('TC-NR-42b: count+list clamp literal Infinity string count values to MAX_SAFE_INTEGER', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-literal-infinity-string-count' })]

    const countRes = createSupabaseMock({ count: 'Infinity' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: Number.MAX_SAFE_INTEGER })

    const listRes = createSupabaseMock({ count: 'Infinity', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(Number.MAX_SAFE_INTEGER)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-literal-infinity-string-count')
  })

  it('TC-NR-42c: count+list clamp literal inf string count values to MAX_SAFE_INTEGER', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-literal-inf-string-count' })]

    const countRes = createSupabaseMock({ count: '+inf' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: Number.MAX_SAFE_INTEGER })

    const listRes = createSupabaseMock({ count: 'inf', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(Number.MAX_SAFE_INTEGER)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-literal-inf-string-count')
  })

  it('TC-NR-37: count+list contracts normalize trailing-decimal numeric-string count values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-trailing-decimal-count' })]

    const countRes = createSupabaseMock({ count: '5.' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: 5 })

    const listRes = createSupabaseMock({ count: '5.', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(5)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-trailing-decimal-count')
  })

  it('TC-NR-38: count+list contracts normalize leading-plus numeric-string count values', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-plus-count' })]

    const countRes = createSupabaseMock({ count: '+5' })
    mockedCreateClient.mockResolvedValueOnce(countRes.supabase as any)

    const countOnly = await GET(makeRequest({ view: 'count' }))
    expect(countOnly.status).toBe(200)
    await expect(countOnly.json()).resolves.toEqual({ count: 5 })

    const listRes = createSupabaseMock({ count: '+5', rows })
    mockedCreateClient.mockResolvedValueOnce(listRes.supabase as any)

    const listOnly = await GET(makeRequest({ view: 'list' }))
    expect(listOnly.status).toBe(200)

    const body = await listOnly.json()
    expect(body.count).toBe(5)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-plus-count')
  })

  it('TC-NR-40: list contract tolerates non-array row payloads from data provider', async () => {
    const { supabase } = createSupabaseMock({
      count: 2,
      rows: { malformed: true },
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(2)
    expect(body.items).toEqual([])
    expect(body.list).toEqual([])
  })

  it('TC-NR-43: list contract normalizes optional nullable row fields to null', async () => {
    const row = sampleNeedsReview({ id: 'evt-null-normalization' }) as NeedsReviewRow & {
      description?: string | null
      updated_at?: string | null
    }
    delete row.description
    delete row.updated_at

    const { supabase } = createSupabaseMock({ count: 1, rows: [row] })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].description).toBeNull()
    expect(body.items[0].updated_at).toBeNull()
    expect(body.list[0].description).toBeNull()
    expect(body.list[0].updated_at).toBeNull()
  })

  it('TC-NR-43b: list contract coerces non-string optional fields to null', async () => {
    const rowWithInvalidOptionals = {
      ...sampleNeedsReview({ id: 'evt-invalid-optional-types' }),
      description: 123,
      updated_at: false,
    }

    const { supabase } = createSupabaseMock({ count: 1, rows: [rowWithInvalidOptionals] })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].description).toBeNull()
    expect(body.items[0].updated_at).toBeNull()
    expect(body.list[0].description).toBeNull()
    expect(body.list[0].updated_at).toBeNull()
  })

  it('TC-NR-44: list contract filters malformed row entries and returns valid records', async () => {
    const goodRow = sampleNeedsReview({ id: 'evt-valid-row' })

    const { supabase } = createSupabaseMock({
      count: 1,
      rows: [null, undefined, { bad: 'shape' }, goodRow],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-valid-row')
    expect(body.list).toHaveLength(1)
    expect(body.list[0].id).toBe('evt-valid-row')
  })

  it('TC-NR-45: count contract short-circuits and never executes list query', async () => {
    const { supabase, userEventQueries } = createSupabaseMock({
      count: 11,
      rows: [sampleNeedsReview({ id: 'evt-should-not-query-list' })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'count' }))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ count: 11 })

    expect(userEventQueries).toHaveLength(1)
    expect(userEventQueries[0].selectColumns).toBe('id')
    expect(userEventQueries[0].selectOptions).toEqual({ count: 'exact', head: true } as any)
  })

  it('TC-NR-58: counts alias preserves count-only payload contract', async () => {
    const { supabase } = createSupabaseMock({
      count: 7,
      rows: [sampleNeedsReview({ id: 'evt-counts-alias' })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'counts' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body).toEqual({ count: 7 })
    expect(body.items).toBeUndefined()
    expect(body.list).toBeUndefined()
  })

  it('TC-NR-59: counts alias also short-circuits and never executes list query', async () => {
    const { supabase, userEventQueries } = createSupabaseMock({
      count: 9,
      rows: [sampleNeedsReview({ id: 'evt-counts-short-circuit' })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: '  CoUnTs  ' }))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ count: 9 })

    expect(userEventQueries).toHaveLength(1)
    expect(userEventQueries[0].selectColumns).toBe('id')
    expect(userEventQueries[0].selectOptions).toEqual({ count: 'exact', head: true } as any)
  })

  it('TC-NR-46: list contract returns parity aliases where list mirrors items exactly', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-parity-1' }), sampleNeedsReview({ id: 'evt-parity-2' })]
    const { supabase } = createSupabaseMock({ count: 2, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(Array.isArray(body.items)).toBe(true)
    expect(Array.isArray(body.list)).toBe(true)
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-47: list contract filters rows with blank required identifiers/timestamps', async () => {
    const goodRow = sampleNeedsReview({ id: 'evt-valid-requireds' })
    const rows = [
      sampleNeedsReview({ id: '' }),
      sampleNeedsReview({ id: 'evt-blank-start', start_time: '   ' }),
      sampleNeedsReview({ id: 'evt-blank-end', end_time: '' }),
      goodRow,
    ]

    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-valid-requireds')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-48: list contract normalizes blank titles to fallback text', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-blank-title', title: '   ' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].title).toBe('Untitled event')
    expect(body.list[0].title).toBe('Untitled event')
  })

  it('TC-NR-49: list contract trims surrounding whitespace from non-blank titles', async () => {
    const rows = [sampleNeedsReview({ id: 'evt-trim-title', title: '  Budget review  ' })]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].title).toBe('Budget review')
    expect(body.list[0].title).toBe('Budget review')
  })

  it('TC-NR-50: list contract trims required id/start/end string fields', async () => {
    const rows = [
      sampleNeedsReview({
        id: '  evt-trim-requireds  ',
        start_time: ' 2026-03-01T15:00:00Z ',
        end_time: ' 2026-03-01T16:00:00Z ',
      }),
    ]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-trim-requireds')
    expect(body.items[0].start_time).toBe('2026-03-01T15:00:00Z')
    expect(body.items[0].end_time).toBe('2026-03-01T16:00:00Z')
    expect(body.list[0]).toEqual(body.items[0])
  })

  it('TC-NR-51: list contract trims non-blank description and updated_at fields', async () => {
    const rows = [
      sampleNeedsReview({
        id: 'evt-trim-optional-fields',
        description: '  Bring old insurance card  ',
        updated_at: ' 2026-03-01T17:00:00Z ',
      }),
    ]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].description).toBe('Bring old insurance card')
    expect(body.items[0].updated_at).toBe('2026-03-01T17:00:00Z')
    expect(body.list[0]).toEqual(body.items[0])
  })

  it('TC-NR-52: list contract normalizes blank description and updated_at to null', async () => {
    const rows = [
      sampleNeedsReview({
        id: 'evt-blank-optional-fields',
        description: '   ',
        updated_at: ' ',
      }),
    ]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].description).toBeNull()
    expect(body.items[0].updated_at).toBeNull()
    expect(body.list[0]).toEqual(body.items[0])
  })

  it('TC-NR-53: list contract keeps rows with non-string title and falls back to Untitled event', async () => {
    const row = {
      ...sampleNeedsReview({ id: 'evt-non-string-title' }),
      title: 12345,
    }

    const { supabase } = createSupabaseMock({ count: 1, rows: [row] })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.count).toBe(1)
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-non-string-title')
    expect(body.items[0].title).toBe('Untitled event')
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-54: list contract normalizes invalid updated_at strings to null', async () => {
    const rows = [
      sampleNeedsReview({
        id: 'evt-invalid-updated-at',
        updated_at: 'not-a-timestamp',
      }),
    ]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].updated_at).toBeNull()
    expect(body.list[0].updated_at).toBeNull()
  })

  it('TC-NR-55: list contract filters rows with invalid required timestamp fields', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-invalid-start', start_time: 'not-a-date' }),
      sampleNeedsReview({ id: 'evt-invalid-end', end_time: 'still-not-a-date' }),
      sampleNeedsReview({ id: 'evt-valid-ts' }),
    ]
    const { supabase } = createSupabaseMock({ count: 3, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-valid-ts')
    expect(body.count).toBe(3)
    expect(body.list).toEqual(body.items)
  })

  it('TC-NR-56: list contract accepts status values with case/whitespace variance and normalizes output', async () => {
    const rows = [
      sampleNeedsReview({ id: 'evt-status-variant', status: '  NEEDS_REVIEW  ' }),
      sampleNeedsReview({ id: 'evt-status-rejected', status: 'review' }),
    ]
    const { supabase } = createSupabaseMock({ count: 2, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe('evt-status-variant')
    expect(body.items[0].status).toBe('needs_review')
    expect(body.list).toEqual(body.items)
    expect(body.count).toBe(2)
  })

  it('TC-NR-57: list contract accepts required timestamps with surrounding whitespace and trims output', async () => {
    const rows = [
      sampleNeedsReview({
        id: 'evt-required-ts-trim',
        start_time: '  2026-03-01T15:00:00Z  ',
        end_time: '  2026-03-01T16:00:00Z  ',
      }),
    ]
    const { supabase } = createSupabaseMock({ count: 1, rows })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ view: 'list' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.items).toHaveLength(1)
    expect(body.items[0].start_time).toBe('2026-03-01T15:00:00Z')
    expect(body.items[0].end_time).toBe('2026-03-01T16:00:00Z')
    expect(body.list[0]).toEqual(body.items[0])
  })
})
