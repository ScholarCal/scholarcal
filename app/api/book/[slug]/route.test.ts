import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeBookingDb } from '@/lib/bookingLinks/testDb'

const state = vi.hoisted(() => ({ db: null as any, live: { verified: true, available: true } as any, slots: [] as Array<{ start: string; end: string }> }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.db }))
vi.mock('@/lib/bookingLinks/slots', () => ({ buildBookingSlots: vi.fn(() => state.slots) }))
vi.mock('@/lib/scheduling/liveAvailability', () => ({ checkLiveAvailability: vi.fn(async () => state.live) }))
vi.mock('@/lib/notifications/defaultReminders', () => ({ resolveCreatedEventReminderSchedule: vi.fn(async () => []) }))
vi.mock('@/lib/notifications/reminderQueue', () => ({ syncEventReminderQueue: vi.fn(async () => undefined) }))
vi.mock('@/lib/scheduling/providerDestinations', () => ({ resolveCalendarDestinations: vi.fn(), createProviderReplicas: vi.fn() }))

import { POST } from './route'
import { buildBookingSlots } from '@/lib/bookingLinks/slots'

const OWNER = '00000000-0000-4000-8000-0000000000aa'
const SLUG = 'book-0123456789abcdef01234567'
const LINK = { id: '00000000-0000-4000-8000-0000000000b1', owner_user_id: OWNER, slug: SLUG, destination_kind: 'personal', shared_calendar_id: null, external_calendar_id: null, duration_minutes: 30, availability_rules: null, reminder_schedule: null }

const START = new Date(Date.now() + 2 * 86400_000); START.setUTCMinutes(0, 0, 0)
const SLOT = { start: START.toISOString(), end: new Date(START.getTime() + 30 * 60_000).toISOString() }
const RESERVATION_ID = '00000000-0000-4000-8000-0000000000c1'

let budget: boolean | 'error'
let reserve: (args: any) => any
function setup() {
  state.db = makeBookingDb({
    booking_links: LINK, user_settings: { timezone: 'America/New_York' }, user_events: { id: 'evt-1', start_time: SLOT.start, end_time: SLOT.end }, booking_link_reservations: [],
  }, (name, args) => {
    if (name === 'consume_booking_link_budget') return budget === 'error' ? { data: null, error: { code: 'XX' } } : { data: budget, error: null }
    if (name === 'reserve_booking_link_slot') return reserve(args)
    throw new Error(`Unexpected RPC ${name}`)
  })
}
const body = (overrides: Record<string, unknown> = {}) => ({ ...SLOT, name: 'Ada Guest', email: 'Ada@Example.com', timezone: 'Europe/London', ...overrides })
const post = (payload: unknown, ip = '203.0.113.9') => POST(new Request(`https://scholarcal.com/api/book/${SLUG}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(payload) }), { params: Promise.resolve({ slug: SLUG }) })
const writes = () => state.db.calls.filter((c: any) => ['insert', 'update', 'delete', 'upsert'].includes(c.op))

describe('POST /api/book/[slug] (guest booking, no session)', () => {
  beforeEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role'
    state.slots = [SLOT]; state.live = { verified: true, available: true }; budget = true
    reserve = () => ({ data: RESERVATION_ID, error: null })
    setup()
  })

  it('TC-BKL-03: books a free slot, creates the owner event with the note, and returns an .ics', async () => {
    const response = await post(body({ note: 'Agenda: thesis\u0007 draft' }))
    expect(response.status).toBe(201)
    const result = await response.json()
    expect(result.status).toBe('confirmed')
    expect(result.ics).toContain('BEGIN:VCALENDAR')
    expect(result.ics).toContain(`UID:booking-${RESERVATION_ID}@scholarcal`)
    const reserveArgs = state.db.rpc.mock.calls.find((c: any) => c[0] === 'reserve_booking_link_slot')[1]
    expect(reserveArgs).toMatchObject({ p_booking_link_id: LINK.id, p_slot_start: SLOT.start, p_slot_end: SLOT.end, p_visitor_name: 'Ada Guest', p_visitor_email: 'ada@example.com', p_visitor_note: 'Agenda: thesis draft' })
    const eventInsert = state.db.calls.find((c: any) => c.table === 'user_events' && c.op === 'insert').args[0]
    expect(eventInsert).toMatchObject({ user_id: OWNER, title: 'Booking with Ada Guest', shared_calendar_id: null, status: 'confirmed' })
    expect(eventInsert.description).toContain('Agenda: thesis draft')
  })

  it('TC-BKL-03: writes to the link destination shared calendar', async () => {
    const shared = { ...LINK, destination_kind: 'shared', shared_calendar_id: '00000000-0000-4000-8000-0000000000d1' }
    state.db = makeBookingDb({ booking_links: shared, user_settings: null, user_events: { id: 'evt-2', start_time: SLOT.start, end_time: SLOT.end }, booking_link_reservations: [] },
      (name) => name === 'consume_booking_link_budget' ? { data: true, error: null } : { data: RESERVATION_ID, error: null })
    expect((await post(body())).status).toBe(201)
    const eventInsert = state.db.calls.find((c: any) => c.table === 'user_events' && c.op === 'insert').args[0]
    expect(eventInsert.shared_calendar_id).toBe(shared.shared_calendar_id)
  })

  it.each([
    ['missing name', { name: '' }],
    ['bad email', { email: 'not-an-email' }],
    ['note too long', { note: 'x'.repeat(1001) }],
    ['bad datetime', { start: 'tomorrow' }],
  ])('TC-BKL-03: rejects %s with 400 and no writes', async (_label, overrides) => {
    const response = await post(body(overrides))
    expect(response.status).toBe(400)
    expect(writes()).toHaveLength(0)
    expect(state.db.rpc).not.toHaveBeenCalledWith('reserve_booking_link_slot', expect.anything())
  })

  it('TC-BKL-04: a filled honeypot is rejected without reserving or creating anything', async () => {
    const response = await post(body({ website: 'http://spam.example' }))
    expect(response.status).toBe(400)
    expect(writes()).toHaveLength(0)
    expect(state.db.rpc).not.toHaveBeenCalledWith('reserve_booking_link_slot', expect.anything())
  })

  it('TC-BKL-04: returns 429 when the booking budget is spent and 503 when the limiter is down', async () => {
    budget = false
    const limited = await post(body())
    expect(limited.status).toBe(429)
    expect(state.db.rpc.mock.calls[0][1].p_action).toBe('book')
    budget = 'error'
    expect((await post(body())).status).toBe(503)
    expect(writes()).toHaveLength(0)
  })

  it('TC-BKL-05: a slot that is not currently offered is refused', async () => {
    state.slots = []
    expect((await post(body())).status).toBe(409)
    expect(writes()).toHaveLength(0)
  })

  it('TC-BKL-05: a live provider conflict is refused before reserving', async () => {
    state.live = { verified: true, available: false }
    const response = await post(body())
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('SLOT_TAKEN')
    expect(state.db.rpc).not.toHaveBeenCalledWith('reserve_booking_link_slot', expect.anything())
  })

  it('TC-BKL-05: two guests racing for the same slot — exactly one booking, the other gets 409', async () => {
    // Model the per-owner advisory lock: the first reservation wins, every later overlapping one returns NULL.
    const held: Array<{ start: string; end: string }> = []
    reserve = (args) => {
      const overlaps = held.some(r => r.start < args.p_slot_end && r.end > args.p_slot_start)
      if (overlaps) return { data: null, error: null }
      held.push({ start: args.p_slot_start, end: args.p_slot_end })
      return { data: RESERVATION_ID, error: null }
    }
    setup()
    const [a, b] = await Promise.all([post(body(), '203.0.113.1'), post(body({ name: 'Bob', email: 'bob@example.com' }), '203.0.113.2')])
    expect([a.status, b.status].sort()).toEqual([201, 409])
    expect(state.db.calls.filter((c: any) => c.table === 'user_events' && c.op === 'insert')).toHaveLength(1)
  })

  it('TC-BKL-07: re-validation counts live bookings on the owner\'s other links and ignores ones whose event was deleted', async () => {
    const live = { booking_link_id: '00000000-0000-4000-8000-0000000000b7', slot_start: SLOT.start, slot_end: SLOT.end, status: 'confirmed', event_id: 'evt-9', event_linked_at: '2026-11-19T00:00:00Z' }
    const deleted = { ...live, booking_link_id: '00000000-0000-4000-8000-0000000000b8', slot_start: SLOT.end, slot_end: new Date(Date.parse(SLOT.end) + 30 * 60_000).toISOString(), event_id: null }
    state.db = makeBookingDb({ booking_links: LINK, user_settings: null, user_events: [], booking_link_reservations: [live, deleted] },
      (name) => name === 'consume_booking_link_budget' ? { data: true, error: null } : { data: RESERVATION_ID, error: null })
    vi.mocked(buildBookingSlots).mockClear()
    await post(body())
    const input = vi.mocked(buildBookingSlots).mock.calls[0][0]
    expect(input.busy).toContainEqual({ start_time: live.slot_start, end_time: live.slot_end, all_day: false })
    expect(input.busy).not.toContainEqual(expect.objectContaining({ start_time: deleted.slot_start }))
    const reservationFilters = state.db.calls.filter((c: any) => c.table === 'booking_link_reservations')
    expect(reservationFilters).toContainEqual(expect.objectContaining({ op: 'eq', args: ['booking_links.owner_user_id', OWNER] }))
  })

  it('TC-BKL-05: rolls the reservation back when event creation fails', async () => {
    state.db = makeBookingDb({ booking_links: LINK, user_settings: null, user_events: null, booking_link_reservations: [] },
      (name) => name === 'consume_booking_link_budget' ? { data: true, error: null } : { data: RESERVATION_ID, error: null })
    expect((await post(body())).status).toBe(503)
    const del = state.db.calls.find((c: any) => c.table === 'booking_link_reservations' && c.op === 'delete')
    expect(del).toBeTruthy()
  })
})
