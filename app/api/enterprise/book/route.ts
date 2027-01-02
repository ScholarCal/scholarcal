import { watchForm } from '@/lib/honeyTraps/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkLiveAvailability } from '@/lib/scheduling/liveAvailability'

export const dynamic = 'force-dynamic'

/**
 * Records an enterprise call request from the public marketing site.
 *
 * Unauthenticated by design (prospects have no account), so this route is the
 * only writer to `enterprise_bookings` and validates everything it accepts.
 * The unique index on (lower(email), slot_start) makes a double-submit
 * idempotent instead of creating duplicate requests.
 */

const bookingSchema = z.object({
  slotStart: z.string().datetime(),
  slotEnd: z.string().datetime(),
  timezone: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  company: z.string().trim().min(1).max(160),
  teamSize: z.string().trim().max(40).optional(),
  useCase: z.string().trim().max(2000).optional(),
})

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const parsed = bookingSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Please check the form and try again.', issues: parsed.error.flatten() },
      { status: 400 },
    )
  }

  watchForm(request, '/enterprise')
  const { slotStart, slotEnd, timezone, name, email, company, teamSize, useCase } = parsed.data

  const start = new Date(slotStart)
  const end = new Date(slotEnd)
  if (end <= start) {
    return NextResponse.json({ error: 'That time range is not valid.' }, { status: 400 })
  }
  if (start.getTime() < Date.now()) {
    return NextResponse.json({ error: 'That time is already in the past.' }, { status: 400 })
  }

  let supabase
  try {
    supabase = createAdminClient()
  } catch {
    return NextResponse.json(
      { error: 'Booking is temporarily unavailable.' },
      { status: 503 },
    )
  }

  // Verify the slot against the host's LIVE calendars before accepting it.
  //
  // The slot grid is built from `user_events`, which is ScholarCal's mirror of
  // the connected calendars. That mirror is only as fresh as the last sync, so
  // an event added in Google a minute ago would still show its slot as open —
  // and the failure mode is double-booking the person taking the call. This is
  // done here rather than for every slot in the grid because a live check per
  // slot would be dozens of provider API calls per page view; Calendly and
  // Bookings draw the grid from cached free/busy and confirm at booking time
  // for the same reason.
  //
  // Fails closed: if availability cannot be verified we decline rather than
  // accept a booking we cannot stand behind.
  const hostUserId = process.env.ENTERPRISE_HOST_USER_ID
  if (hostUserId) {
    try {
      const live = await checkLiveAvailability(supabase, hostUserId, { start, end })
      if (!live.verified) {
        return NextResponse.json(
          {
            error:
              'We could not confirm that time against the calendar just now. Please try again in a moment.',
            code: 'AVAILABILITY_UNVERIFIED',
          },
          { status: 503 },
        )
      }
      if (!live.available) {
        return NextResponse.json(
          {
            error: 'That time was just taken. Please pick another.',
            code: 'SLOT_TAKEN',
          },
          { status: 409 },
        )
      }
    } catch (error) {
      console.error('[enterprise/book] live availability check failed', error)
      return NextResponse.json(
        {
          error:
            'We could not confirm that time against the calendar just now. Please try again in a moment.',
          code: 'AVAILABILITY_UNVERIFIED',
        },
        { status: 503 },
      )
    }
  }

  const { data, error } = await supabase
    .from('enterprise_bookings')
    .insert({
      slot_start: start.toISOString(),
      slot_end: end.toISOString(),
      timezone,
      contact_name: name,
      contact_email: email,
      company,
      team_size: teamSize ?? null,
      use_case: useCase ?? null,
      status: 'requested',
    })
    .select('id, slot_start, slot_end')
    .single()

  if (error) {
    // 23505 = unique violation: this email already requested this slot. Treat as
    // success so a double-click doesn't read as a failure to the prospect.
    if ((error as { code?: string }).code === '23505') {
      return NextResponse.json({ status: 'requested', duplicate: true }, { status: 200 })
    }
    return NextResponse.json(
      { error: 'We could not record that request. Please try again.' },
      { status: 502 },
    )
  }

  return NextResponse.json({ status: 'requested', booking: data }, { status: 201 })
}
