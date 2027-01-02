import { watchForm } from '@/lib/honeyTraps/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { computeOfferedSlots, isValidBookingSlug, loadActiveBookingLink } from '@/lib/bookingLinks/publicLink'
import { consumeBookingBudget } from '@/lib/bookingLinks/rateLimit'
import { buildSingleEventICal } from '@/lib/calendar/ical'
import { checkLiveAvailability } from '@/lib/scheduling/liveAvailability'
import { resolveCreatedEventReminderSchedule } from '@/lib/notifications/defaultReminders'
import { syncEventReminderQueue } from '@/lib/notifications/reminderQueue'
import { createProviderReplicas, resolveCalendarDestinations } from '@/lib/scheduling/providerDestinations'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
// Control characters (other than the newlines a note may contain) are stripped
// so a guest cannot smuggle header-like or terminal sequences into the owner's event.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
const singleLine = (value: string) => value.replace(/[\r\n\t]+/g, ' ').replace(CONTROL, '').trim()

const schema = z.object({
  start: z.string().datetime(), end: z.string().datetime(), name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200), timezone: z.string().trim().min(1).max(64),
  note: z.string().max(1000).optional().nullable(),
  // Honeypot: hidden from people, filled in by form-filling bots (BKL-004).
  website: z.string().max(500).optional().nullable(),
})

function json(body: unknown, status: number, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } })
}

/**
 * Guest booking (BKL-003): no account, no session. The slot is re-derived
 * server-side, live-checked, and reserved under a per-owner lock so two guests
 * cannot take overlapping time.
 */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug
  if (!isValidBookingSlug(slug)) return json({ error: 'This booking link is unavailable.' }, 404)
  const db = createAdminClient()
  const budget = await consumeBookingBudget(db, request, slug, 'book')
  if (budget === 'limited') return json({ error: 'Too many booking attempts. Please wait a few minutes and try again.', code: 'RATE_LIMITED' }, 429, { 'Retry-After': '600' })
  if (budget === 'unavailable') return json({ error: 'Booking is temporarily unavailable. Please try again shortly.' }, 503)

  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return json({ error: 'Choose a time and enter your name and email.' }, 400)
  watchForm(request, '/book')
  const input = parsed.data
  if (input.website && input.website.trim()) return json({ error: 'We could not book that time.' }, 400)
  const name = singleLine(input.name)
  const email = input.email.toLowerCase()
  const note = (input.note ?? '').replace(CONTROL, '').trim() || null
  if (!name) return json({ error: 'Choose a time and enter your name and email.' }, 400)
  const start = new Date(input.start); const end = new Date(input.end)
  if (end <= start || start <= new Date()) return json({ error: 'That time is no longer available. Choose another.' }, 409)
  const link = await loadActiveBookingLink(db, slug)
  if (!link) return json({ error: 'This booking link is unavailable.' }, 404)

  const { timezone, slots: offered } = await computeOfferedSlots(db, link)
  if (!offered.some(slot => slot.start === start.toISOString() && slot.end === end.toISOString())) return json({ error: 'That time is no longer available. Choose another.' }, 409)
  try {
    const live = await checkLiveAvailability(db as any, link.owner_user_id, { start, end })
    if (!live.verified) return json({ error: 'We could not confirm that time just now. Please try again.', code: 'AVAILABILITY_UNVERIFIED' }, 503)
    if (!live.available) return json({ error: 'That time was just taken. Choose another.', code: 'SLOT_TAKEN' }, 409)
  } catch { return json({ error: 'We could not confirm that time just now. Please try again.', code: 'AVAILABILITY_UNVERIFIED' }, 503) }

  // Atomic per-owner reservation: refuses any overlap with another confirmed
  // reservation on any of the owner's links (BKL-005).
  const { data: reservationId, error: reservationError } = await (db as any).rpc('reserve_booking_link_slot', {
    p_booking_link_id: link.id, p_slot_start: start.toISOString(), p_slot_end: end.toISOString(),
    p_visitor_name: name, p_visitor_email: email, p_timezone: input.timezone, p_visitor_note: note,
  })
  if (reservationError) {
    if (reservationError.code === 'P0002') return json({ error: 'This booking link is unavailable.' }, 404)
    console.error('[booking-links.reserve]', { code: reservationError.code ?? 'UNKNOWN' })
    return json({ error: 'We could not create the booking. Please try again.' }, 503)
  }
  if (typeof reservationId !== 'string' || !reservationId) return json({ error: 'That time was just taken. Choose another.', code: 'SLOT_TAKEN' }, 409)
  try {
    const reminderSchedule = await resolveCreatedEventReminderSchedule({ db, userId: link.owner_user_id, event: { start_time: start.toISOString(), all_day: false }, explicitSchedule: (link.reminder_schedule as any) ?? undefined })
    const reminderMinutes = reminderSchedule.flatMap((entry: any) => Number.isInteger(entry?.offset_minutes) ? [entry.offset_minutes] : [])
    const description = `Booked through ScholarCal. Contact: ${email}${note ? `\n\nNote from ${name}:\n${note}` : ''}`
    const { data: event, error: eventError } = await (db as any).from('user_events').insert({
      user_id: link.owner_user_id, title: `Booking with ${name}`, description, start_time: start.toISOString(), end_time: end.toISOString(), status: 'confirmed', all_day: false,
      shared_calendar_id: link.destination_kind === 'shared' ? link.shared_calendar_id : null, reminder_schedule: reminderSchedule, availability_verification: 'verified',
    }).select('*').single()
    if (eventError || !event) throw new Error('Event creation failed')
    if (link.destination_kind === 'external' && link.external_calendar_id) {
      const destination = await resolveCalendarDestinations(db as any, link.owner_user_id, { calendarIds: [link.external_calendar_id] })
      if (destination.unsatisfiedDestinationCount || destination.calendars.length !== 1) throw new Error('Connected calendar is unavailable')
      await createProviderReplicas(db as any, {
        userId: link.owner_user_id, commandId: `booking:${reservationId}`, event, calendars: destination.calendars,
        timezone, attendees: [email], reminderMinutes,
      })
    }
    await syncEventReminderQueue({ db, event }).catch(() => undefined)
    await (db as any).from('booking_link_reservations').update({ event_id: event.id }).eq('id', reservationId)
    // No guest email exists for booking links, so the guest gets a calendar
    // file to download from the confirmation screen instead (BKL-003).
    const ics = buildSingleEventICal({
      id: `booking-${reservationId}`, title: `${link.duration_minutes}-minute meeting (booked via ScholarCal)`,
      description: note ? `Your note: ${note}` : null, start_time: event.start_time, end_time: event.end_time,
      status: 'confirmed', created_at: new Date().toISOString(),
    })
    return json({ status: 'confirmed', booking: { start: event.start_time, end: event.end_time }, ics }, 201)
  } catch {
    await (db as any).from('booking_link_reservations').delete().eq('id', reservationId)
    return json({ error: 'We could not create the booking. Please try again.' }, 503)
  }
}
