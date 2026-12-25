import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildCallSlots } from '@/lib/enterprise/bookingSlots'

export const dynamic = 'force-dynamic'

/**
 * Public availability for the enterprise "book a call" page.
 *
 * Reads the sales host's real calendar and returns open slots. Only slot
 * boundaries are exposed — never event titles, attendees, or any other
 * calendar content — so publishing this endpoint does not leak the host's
 * schedule beyond "busy or not".
 */

const CALL_MINUTES = 30
const DEFAULT_TIMEZONE = 'America/New_York'

export async function GET(request: Request) {
  const hostUserId = process.env.ENTERPRISE_HOST_USER_ID
  if (!hostUserId) {
    // Not configured yet — the page falls back to its request-a-time form
    // rather than showing a broken picker.
    return NextResponse.json(
      { slots: [], configured: false, durationMinutes: CALL_MINUTES },
      { status: 200 },
    )
  }

  // The visitor's timezone is only for display — the browser formats the ISO
  // instants we return. Business hours must be resolved in the HOST's timezone,
  // otherwise 9-to-5 gets computed wherever the visitor happens to be: a
  // visitor in Tokyo would be offered "9:00 AM" that is 8pm for the person
  // taking the call.
  const url = new URL(request.url)
  const viewerTimezone = url.searchParams.get('timezone') || DEFAULT_TIMEZONE

  // Reading the host's busy times means bypassing RLS, which needs the service
  // role. If it isn't configured, degrade exactly like the unconfigured case —
  // the page shows its "tell us when suits you" form instead of an error.
  let supabase
  try {
    supabase = createAdminClient()
  } catch {
    return NextResponse.json(
      { slots: [], configured: false, durationMinutes: CALL_MINUTES },
      { status: 200 },
    )
  }

  const { data: hostSettings } = await supabase
    .from('user_settings')
    .select('timezone')
    .eq('user_id', hostUserId)
    .maybeSingle()

  const hostTimezone =
    (hostSettings as { timezone?: string } | null)?.timezone || DEFAULT_TIMEZONE

  const now = new Date()
  // Must cover the full slot horizon plus a day. If this window is shorter than
  // daysAhead, the days past its edge come back with no busy events and are
  // offered as completely free — the worst possible way to be wrong.
  const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  // Calendar events live in `user_events` (not `events`). Cancelled entries must
  // not block a slot, and all-day entries are ignored downstream by
  // findFreeWindows since a holiday doesn't consume schedulable time.
  const { data: events, error } = await supabase
    .from('user_events')
    .select('start_time, end_time, all_day')
    .eq('user_id', hostUserId)
    .neq('status', 'cancelled')
    .neq('status', 'agent_job')
    .lt('start_time', horizon.toISOString())
    .gte('end_time', now.toISOString())

  if (error) {
    return NextResponse.json(
      { error: 'Could not load availability.' },
      { status: 502 },
    )
  }

  // Slots someone else already asked for are withheld so two prospects are
  // never shown the same time.
  const { data: pending } = await supabase
    .from('enterprise_bookings')
    .select('slot_start')
    .in('status', ['requested', 'confirmed'])
    .gte('slot_start', now.toISOString())

  const slots = buildCallSlots(events ?? [], {
    timezone: hostTimezone,
    now,
    durationMinutes: CALL_MINUTES,
    // Four weeks out: someone planning a month ahead should be able to book,
    // and the day picker only shows days that actually have openings.
    daysAhead: 28,
    dayStartHour: 9,
    dayEndHour: 17,
    leadTimeHours: 12,
    maxSlots: 400,
    maxPerDay: 16,
    takenStarts: (pending ?? []).map((row) => row.slot_start as string),
  })

  return NextResponse.json({
    slots,
    configured: true,
    durationMinutes: CALL_MINUTES,
    // Echoed so the UI can label times, and so a mismatch is debuggable.
    timezone: viewerTimezone,
    hostTimezone,
  })
}
