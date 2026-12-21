import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()

let calendarRow: Record<string, unknown> | null = null
const updateOps: Array<{ table: string; payload: any; filters: any[] }> = []

const mockFrom = vi.fn((table: string) => {
  const filters: any[] = []
  const builder: any = {
    select: vi.fn(() => builder),
    eq: vi.fn((c: string, v: any) => (filters.push(['eq', c, v]), builder)),
    neq: vi.fn((c: string, v: any) => (filters.push(['neq', c, v]), builder)),
    in: vi.fn((c: string, v: any) => (filters.push(['in', c, v]), builder)),
    maybeSingle: vi.fn(async () => ({ data: calendarRow, error: null })),
    update: vi.fn((payload: any) => {
      updateOps.push({ table, payload, filters })
      return builder
    }),
    then: (resolve: any) => Promise.resolve({ data: null, error: null }).then(resolve),
  }
  return builder
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockGetUser }, from: mockFrom }),
}))

import { PATCH } from './route'
import { chooseCalendarDestinations } from '@/lib/scheduling/providerDestinations'

function makeRequest(body: unknown): Request {
  return new Request('https://example.com/api/integrations/calendars/cal-row-1', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const context = { params: Promise.resolve({ id: 'cal-row-1' }) }

beforeEach(() => {
  vi.clearAllMocks()
  updateOps.length = 0
  calendarRow = {
    id: 'cal-row-1',
    user_id: 'user-1',
    connection_id: 'google-connection',
    external_id: 'en.usa#holiday@group.v.calendar.google.com',
    name: 'Holidays in United States',
    sync_enabled: true,
    is_read_only: false,
    is_write_default: false,
    use_for_availability: true,
    calendar_integrations: { provider: 'google', status: 'active' },
  }
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
})

describe('PATCH /api/integrations/calendars/[id]', () => {
  it('TC-CAL-01: disabling a calendar stales its synced events', async () => {
    const res = await PATCH(makeRequest({ sync_enabled: false }), context)

    expect(res.status).toBe(200)
    const calendarUpdate = updateOps.find((o) => o.table === 'external_calendars')
    expect(calendarUpdate?.payload).toMatchObject({
      sync_enabled: false,
      is_write_default: false,
      use_for_availability: false,
    })
    expect(calendarUpdate?.filters).toContainEqual(['eq', 'user_id', 'user-1'])

    const eventsUpdate = updateOps.find((o) => o.table === 'external_events')
    expect(eventsUpdate?.payload).toMatchObject({ is_stale: true })
    expect(eventsUpdate?.filters).toContainEqual([
      'eq',
      'external_calendar_id',
      'en.usa#holiday@group.v.calendar.google.com',
    ])
    expect(eventsUpdate?.filters).toContainEqual(['eq', 'user_id', 'user-1'])
    expect(eventsUpdate?.filters).toContainEqual(['eq', 'provider', 'google'])
  })

  it('TC-CAL-02: re-enabling a calendar unstales its events', async () => {
    const res = await PATCH(makeRequest({ sync_enabled: true }), context)

    expect(res.status).toBe(200)
    const eventsUpdate = updateOps.find((o) => o.table === 'external_events')
    expect(eventsUpdate?.payload).toMatchObject({ is_stale: false })
  })

  it('TC-CAL-03: unknown calendar → 404', async () => {
    calendarRow = null

    const res = await PATCH(makeRequest({ sync_enabled: false }), context)

    expect(res.status).toBe(404)
    expect(updateOps).toHaveLength(0)
  })

  it('TC-CAL-04: invalid body → 400', async () => {
    const res = await PATCH(makeRequest({ sync_enabled: 'nope' }), context)
    expect(res.status).toBe(400)
  })

  it('TC-CAL-05: unauthenticated → 401', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })

    const res = await PATCH(makeRequest({ sync_enabled: false }), context)

    expect(res.status).toBe(401)
  })

  it('TC-CAL-06: selects a writable calendar as the provider default without changing visibility', async () => {
    const res = await PATCH(makeRequest({ is_write_default: true }), context)

    expect(res.status).toBe(200)
    expect(updateOps.some((operation) => operation.table === 'external_calendars'
      && operation.payload.is_write_default === true)).toBe(true)
    expect(updateOps.some((operation) => operation.table === 'external_events')).toBe(false)
  })

  it('TC-CAL-07: availability participation can be disabled independently of sync', async () => {
    const res = await PATCH(makeRequest({ use_for_availability: false }), context)

    expect(res.status).toBe(200)
    expect(updateOps.some((operation) => operation.table === 'external_calendars'
      && operation.payload.use_for_availability === false)).toBe(true)
    expect(updateOps.some((operation) => operation.table === 'external_events')).toBe(false)
  })

  it('TC-CAL-08: a read-only calendar cannot become a write default', async () => {
    calendarRow = { ...calendarRow, is_read_only: true }
    const res = await PATCH(makeRequest({ is_write_default: true }), context)
    expect(res.status).toBe(409)
    expect(updateOps).toHaveLength(0)
  })

  it('TC-CAL-09: a disabled calendar cannot be selected for writes or availability', async () => {
    calendarRow = { ...calendarRow, sync_enabled: false }

    const writeResponse = await PATCH(makeRequest({ is_write_default: true }), context)
    const availabilityResponse = await PATCH(makeRequest({ use_for_availability: true }), context)

    expect(writeResponse.status).toBe(409)
    expect(availabilityResponse.status).toBe(409)
    expect(updateOps).toHaveLength(0)
  })

  it('TC-CAL-10: inactive or unsupported integrations cannot become scheduling targets', async () => {
    calendarRow = {
      ...calendarRow,
      calendar_integrations: { provider: 'google', status: 'expired' },
    }
    const inactiveResponse = await PATCH(makeRequest({ is_write_default: true }), context)

    calendarRow = {
      ...calendarRow,
      calendar_integrations: { provider: 'canvas', status: 'active' },
    }
    const unsupportedResponse = await PATCH(makeRequest({ use_for_availability: true }), context)

    expect(inactiveResponse.status).toBe(409)
    expect(unsupportedResponse.status).toBe(409)
    expect(updateOps).toHaveLength(0)
  })

  it('TC-CAL-11: a saved default is immediately consumable by destination resolution', async () => {
    const response = await PATCH(makeRequest({ is_write_default: true }), context)
    const body = await response.json()

    const resolution = chooseCalendarDestinations([{
      id: body.calendar.id,
      connection_id: body.calendar.connection_id,
      external_id: body.calendar.external_id,
      name: body.calendar.name,
      is_primary: false,
      is_read_only: body.calendar.is_read_only,
      sync_enabled: body.calendar.sync_enabled,
      is_write_default: body.calendar.is_write_default,
      calendar_integrations: body.calendar.calendar_integrations,
    }], {})

    expect(resolution.mode).toBe('saved_defaults')
    expect(resolution.calendars).toEqual([
      expect.objectContaining({ id: 'cal-row-1', provider: 'google' }),
    ])
  })
})
