import { MAX_AGENT_EVENT_LIST } from '@/lib/events/agentEvents'
import { publicConnectedEvents } from '@/lib/publicApi/connectedEvents'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateApiKey } from '@/lib/auth/apiKey'

const mockMaybeSingle = vi.fn()
const availabilityExclusion = vi.fn()
const mockFrom = vi.fn((table: string) => {
  if (table === 'api_keys') {
    return {
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: mockMaybeSingle })) })),
      update: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })),
    }
  }
  if (table === 'user_events') {
    const builder: any = {
      select: vi.fn(() => builder),
      eq: vi.fn(() => builder),
      neq: (...args: unknown[]) => { availabilityExclusion(...args); return builder },
      gte: vi.fn(() => builder),
      lte: vi.fn(() => builder),
      order: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      then: (resolve: any) =>
        Promise.resolve({
          data: [
            {
              id: 'evt-1',
              start_time: '2026-07-15T15:00:00.000Z',
              end_time: '2026-07-15T15:30:00.000Z',
              title: 'Standup',
              status: 'confirmed',
            },
          ],
          error: null,
        }).then(resolve),
    }
    return builder
  }
  throw new Error(`unexpected table ${table}`)
})
const mockSupabase = { from: mockFrom, auth: { getUser: vi.fn() } }

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockSupabase }))

import { GET } from './route'

const { key: VALID_KEY } = generateApiKey()

function makeRequest(authHeader?: string): Request {
  const url =
    'https://example.com/api/public/v1/calendar/availability?start=2026-07-15T00:00:00.000Z&end=2026-07-16T00:00:00.000Z'
  return new Request(url, {
    headers: authHeader ? { authorization: authHeader } : {},
  })
}

function keyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'key-1',
    user_id: 'user-1',
    scopes: ['agent:read'],
    revoked_at: null,
    expires_at: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockMaybeSingle.mockResolvedValue({ data: keyRow(), error: null })
})

describe('GET /api/public/v1/calendar/availability auth', () => {
  it('TC-PV-10: missing Authorization header → 401', async () => {
    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
  })

  it('TC-PV-11: expired key → 401', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: keyRow({ expires_at: new Date(Date.now() - 1000).toISOString() }),
      error: null,
    })
    const res = await GET(makeRequest(`Bearer ${VALID_KEY}`))
    expect(res.status).toBe(401)
  })

  it('TC-PV-12: key without agent:read scope → 403', async () => {
    mockMaybeSingle.mockResolvedValue({ data: keyRow({ scopes: [] }), error: null })
    const res = await GET(makeRequest(`Bearer ${VALID_KEY}`))
    expect(res.status).toBe(403)
  })

  it('TC-PV-13: valid key returns events → 200', async () => {
    const res = await GET(makeRequest(`Bearer ${VALID_KEY}`))
    expect(res.status).toBe(200)
    const payload = await res.json()
    expect(payload.success).toBe(true)
    expect(payload.data).toHaveLength(1)
    expect(availabilityExclusion).toHaveBeenCalledWith('status', 'agent_job')
  })
})

vi.mock('@/lib/publicApi/connectedEvents', () => ({
  publicConnectedEvents: vi.fn(async () => ({
    events: [{ title: 'Holiday', provider: 'google', view_only: true, start_time: '2026-07-15T10:00:00Z' }],
    partial: false,
  })),
}))

it('AST-039 includes provider rows on opt-in', async () => {
  const response = await GET(new Request(makeRequest().url + '&include_connected=true', { headers: { authorization: `Bearer ${VALID_KEY}` } }))
  const body = await response.json()
  expect(body.truncated).toBe(false)
  expect(body.data).toContainEqual(expect.objectContaining({ provider: 'google', view_only: true }))
})

it('AST-039 leaves the default availability response unchanged', async () => {
  const body = await (await GET(makeRequest(`Bearer ${VALID_KEY}`))).json()
  expect(body.data).toHaveLength(1)
  expect(body).not.toHaveProperty('connected_partial')
})

it('AST-039 rejects connected availability over 92 days before reading calendars', async () => {
  const request = makeRequest(`Bearer ${VALID_KEY}`)
  const url = request.url.replace('2026-07-16', '2026-10-16')
  const response = await GET(new Request(url + '&include_connected=true', request))
  expect(response.status).toBe(400)
  expect((await response.json()).error).toContain('92 days')
  expect(publicConnectedEvents).not.toHaveBeenCalled()
  expect((await GET(new Request(url, request))).status).toBe(200)
})

it('AST-039 flags truncation after merging local and connected availability', async () => {
  vi.mocked(publicConnectedEvents).mockResolvedValueOnce({
    events: Array(MAX_AGENT_EVENT_LIST).fill({ start_time: '2026-07-15T10:00:00Z', provider: 'google' }),
    partial: false,
  })
  const request = makeRequest(`Bearer ${VALID_KEY}`)
  const body = await (await GET(new Request(request.url + '&include_connected=true', request))).json()
  expect(body.truncated).toBe(true)
  expect(body.data).toHaveLength(MAX_AGENT_EVENT_LIST)
  expect(body.data.at(-1).provider).toBe('google')
})
