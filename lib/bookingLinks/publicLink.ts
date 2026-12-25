import { buildBookingSlots, type BookingAvailabilityRules } from '@/lib/bookingLinks/slots'
import type { CallSlot } from '@/lib/enterprise/bookingSlots'

export const BOOKING_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{5,79}$/

/** Columns a public route may read from booking_links. Never select('*') for guests. */
export const PUBLIC_LINK_COLUMNS = 'id,owner_user_id,slug,destination_kind,shared_calendar_id,external_calendar_id,duration_minutes,availability_rules,reminder_schedule'

export type PublicBookingLink = {
  id: string
  owner_user_id: string
  slug: string
  destination_kind: 'personal' | 'shared' | 'external'
  shared_calendar_id: string | null
  external_calendar_id: string | null
  duration_minutes: number
  availability_rules: BookingAvailabilityRules | null
  reminder_schedule: unknown
}

export function isValidBookingSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && BOOKING_SLUG_PATTERN.test(slug)
}

export async function loadActiveBookingLink(db: any, slug: string): Promise<PublicBookingLink | null> {
  if (!isValidBookingSlug(slug)) return null
  const { data } = await db.from('booking_links').select(PUBLIC_LINK_COLUMNS).eq('slug', slug).eq('is_active', true).maybeSingle()
  return (data as PublicBookingLink | null) ?? null
}

/**
 * A confirmed reservation holds time unless its event was deleted: event_id is
 * ON DELETE SET NULL, and event_linked_at shows an event had been linked. A
 * NULL event_id without event_linked_at is a booking still being created and
 * keeps holding its time. Mirrors the overlap check in
 * reserve_booking_link_slot (migration 20261119090000) so offered slots and
 * the reservation agree.
 */
export function isActiveReservation(row: { status?: string | null; event_id?: string | null; event_linked_at?: string | null }): boolean {
  if (row.status != null && row.status !== 'confirmed') return false
  return !(row.event_id == null && row.event_linked_at != null)
}

type ReservationRow = { booking_link_id: string; slot_start: string; slot_end: string; status?: string | null; event_id: string | null; event_linked_at: string | null }

/**
 * Slots the guest may book, computed server-side from the owner's busy
 * intervals. Only start/end/all_day are read, so no event title, description,
 * location or attendee can reach the guest (BKL-002).
 *
 * Reservations are read across all of the owner's links, because
 * reserve_booking_link_slot refuses an overlap with any of them (BKL-005);
 * reservations whose event was deleted are ignored by both.
 */
export async function computeOfferedSlots(db: any, link: PublicBookingLink): Promise<{ timezone: string; slots: CallSlot[] }> {
  const nowIso = new Date().toISOString()
  const [{ data: settings }, { data: events }, { data: reservations }] = await Promise.all([
    db.from('user_settings').select('timezone').eq('user_id', link.owner_user_id).maybeSingle(),
    db.from('user_events').select('start_time,end_time,all_day').eq('user_id', link.owner_user_id).neq('status', 'canceled').neq('status', 'agent_job').gte('end_time', nowIso),
    db.from('booking_link_reservations')
      .select('booking_link_id,slot_start,slot_end,status,event_id,event_linked_at,booking_links!inner(owner_user_id)')
      .eq('booking_links.owner_user_id', link.owner_user_id)
      .eq('status', 'confirmed')
      .gte('slot_end', nowIso),
  ])
  const timezone = settings?.timezone || 'America/New_York'
  const active = (Array.isArray(reservations) ? reservations as ReservationRow[] : []).filter(isActiveReservation)
  const slots = buildBookingSlots({
    busy: [...(Array.isArray(events) ? events : []), ...active.map((row) => ({ start_time: row.slot_start, end_time: row.slot_end, all_day: false }))],
    timezone, durationMinutes: link.duration_minutes, rules: link.availability_rules,
    takenStarts: active.filter((row) => row.booking_link_id === link.id).map((row) => row.slot_start),
  })
  return { timezone, slots }
}
