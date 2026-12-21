import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { computeOfferedSlots, isValidBookingSlug, loadActiveBookingLink } from '@/lib/bookingLinks/publicLink'
import { consumeBookingBudget } from '@/lib/bookingLinks/rateLimit'
import { loadPublicBranding } from '@/lib/bookingLinks/branding'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const UNAVAILABLE = { error: 'This booking link is unavailable.' }

/**
 * Public, sign-in-free slot list for a booking link (BKL-001/002). Returns
 * only open start/end pairs, the duration, the owner's timezone and, when the
 * owner's tier allows it, branding asset URLs — never event details.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug
  if (!isValidBookingSlug(slug)) return NextResponse.json(UNAVAILABLE, { status: 404, headers: NO_STORE })
  const db = createAdminClient()
  // Reads fail open if the limiter itself is down, so a limiter outage does
  // not take every booking page offline; bookings fail closed.
  if (await consumeBookingBudget(db, request, slug, 'view') === 'limited') {
    return NextResponse.json({ error: 'Too many requests. Please wait a minute and try again.', code: 'RATE_LIMITED' }, { status: 429, headers: { ...NO_STORE, 'Retry-After': '60' } })
  }
  const link = await loadActiveBookingLink(db, slug)
  if (!link) return NextResponse.json(UNAVAILABLE, { status: 404, headers: NO_STORE })
  const [{ timezone, slots }, branding] = await Promise.all([
    computeOfferedSlots(db, link),
    loadPublicBranding(db, link.owner_user_id, link.slug).catch(() => null),
  ])
  return NextResponse.json({
    slug: link.slug, durationMinutes: link.duration_minutes, timezone,
    slots: slots.map(slot => ({ start: slot.start, end: slot.end })),
    branding,
  }, { headers: NO_STORE })
}
