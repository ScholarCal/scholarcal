import { describe, expect, it } from 'vitest'
import { makeBookingDb } from '@/lib/bookingLinks/testDb'
import { computeOfferedSlots, isActiveReservation, type PublicBookingLink } from './publicLink'

const OWNER = '00000000-0000-4000-8000-0000000000aa'
const LINK_A: PublicBookingLink = { id: '00000000-0000-4000-8000-0000000000a1', owner_user_id: OWNER, slug: 'book-aaaaaaaaaaaaaaaaaaaaaaaa', destination_kind: 'personal', shared_calendar_id: null, external_calendar_id: null, duration_minutes: 30, availability_rules: null, reminder_schedule: null }
const LINK_B_ID = '00000000-0000-4000-8000-0000000000b2'

function db(reservations: any[]) {
  return makeBookingDb({ user_settings: { timezone: 'America/New_York' }, user_events: [], booking_link_reservations: reservations }, () => ({ data: null, error: null }))
}
const overlaps = (slot: { start: string; end: string }, r: { slot_start: string; slot_end: string }) => slot.start < r.slot_end && slot.end > r.slot_start

describe('isActiveReservation', () => {
  it('TC-BKL-07: a confirmed reservation with its event holds time', () => {
    expect(isActiveReservation({ status: 'confirmed', event_id: 'evt', event_linked_at: '2026-11-19T00:00:00Z' })).toBe(true)
  })
  it('TC-BKL-07: a booking still being created (no event yet, never linked) holds time', () => {
    expect(isActiveReservation({ status: 'confirmed', event_id: null, event_linked_at: null })).toBe(true)
  })
  it('TC-BKL-07: a reservation whose event the owner deleted does not', () => {
    expect(isActiveReservation({ status: 'confirmed', event_id: null, event_linked_at: '2026-11-19T00:00:00Z' })).toBe(false)
  })
  it('TC-BKL-07: a cancelled reservation does not', () => {
    expect(isActiveReservation({ status: 'cancelled', event_id: 'evt', event_linked_at: '2026-11-19T00:00:00Z' })).toBe(false)
  })
})

describe('computeOfferedSlots across the owner\'s links (BKL-005)', () => {
  it('reads confirmed reservations for every link of the owner, not just this one', async () => {
    const client = db([])
    await computeOfferedSlots(client, LINK_A)
    const filters = client.calls.filter((c: any) => c.table === 'booking_link_reservations')
    expect(filters.find((c: any) => c.op === 'select')!.args[0]).toContain('booking_links!inner(owner_user_id)')
    expect(filters).toContainEqual(expect.objectContaining({ op: 'eq', args: ['booking_links.owner_user_id', OWNER] }))
    expect(filters).toContainEqual(expect.objectContaining({ op: 'eq', args: ['status', 'confirmed'] }))
    expect(filters.some((c: any) => c.op === 'eq' && c.args[0] === 'booking_link_id')).toBe(false)
  })

  it('TC-BKL-07: a live booking on another link is not offered here (the reserve RPC would refuse it)', async () => {
    const { slots: before } = await computeOfferedSlots(db([]), LINK_A)
    const target = before[3]
    const reservation = { booking_link_id: LINK_B_ID, slot_start: target.start, slot_end: target.end, status: 'confirmed', event_id: 'evt-b', event_linked_at: '2026-11-19T00:00:00Z' }
    const { slots } = await computeOfferedSlots(db([reservation]), LINK_A)
    expect(slots.some((slot) => overlaps(slot, reservation))).toBe(false)
  })

  it('TC-BKL-07: regression — after the owner deletes a booked event, every link offers the freed time again', async () => {
    const { slots: before } = await computeOfferedSlots(db([]), LINK_A)
    const target = before[3]
    const stale = { booking_link_id: LINK_B_ID, slot_start: target.start, slot_end: target.end, status: 'confirmed', event_id: null, event_linked_at: '2026-11-19T00:00:00Z' }
    const { slots } = await computeOfferedSlots(db([stale]), LINK_A)
    expect(slots).toContainEqual(target)
    // The same stale row on this link frees its own start too (the RPC clears it before inserting).
    const { slots: own } = await computeOfferedSlots(db([{ ...stale, booking_link_id: LINK_A.id }]), LINK_A)
    expect(own).toContainEqual(target)
  })

  it('TC-BKL-07: a booking still being created keeps its time on every link', async () => {
    const { slots: before } = await computeOfferedSlots(db([]), LINK_A)
    const target = before[3]
    const inFlight = { booking_link_id: LINK_B_ID, slot_start: target.start, slot_end: target.end, status: 'confirmed', event_id: null, event_linked_at: null }
    const { slots } = await computeOfferedSlots(db([inFlight]), LINK_A)
    expect(slots.some((slot) => overlaps(slot, inFlight))).toBe(false)
  })
})
