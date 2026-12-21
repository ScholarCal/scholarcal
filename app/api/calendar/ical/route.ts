import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { buildICalFeed } from '@/lib/calendar/ical'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * GET /api/calendar/ical?token=<feed_token>
 *
 * Returns a text/calendar iCal feed. Authenticated via feed_token (not Supabase session)
 * so external calendar apps (Apple Calendar, Google Calendar) can subscribe.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const token = searchParams.get('token')

  if (!token) {
    return NextResponse.json({ error: 'Missing token parameter' }, { status: 400 })
  }

  // Use service role to look up feed_token → user_id
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
  }

  const supabase = createClient(supabaseUrl, serviceKey)

  // Find user by feed_token
  const { data: settings, error: settingsError } = await supabase
    .from('user_settings')
    .select('user_id')
    .eq('feed_token', token)
    .single()

  if (settingsError || !settings?.user_id) {
    return NextResponse.json({ error: 'Invalid or expired feed token' }, { status: 401 })
  }

  // Fetch active events for this user (last 90 days + next 365 days)
  const now = new Date()
  const start = new Date(now)
  start.setDate(start.getDate() - 90)
  const end = new Date(now)
  end.setFullYear(end.getFullYear() + 1)

  const { data: events, error: eventsError } = await supabase
    .from('user_events')
    .select('id, title, description, start_time, end_time, status, created_at, updated_at')
    .eq('user_id', settings.user_id)
    // This token represents the user's Personal ScholarCal feed. Shared
    // calendars are separate destinations and must not leak into an Apple or
    // Google subscription merely because this user created the shared event.
    .is('shared_calendar_id', null)
    .neq('status', 'canceled')
    .gte('start_time', start.toISOString())
    .lte('start_time', end.toISOString())
    .order('start_time', { ascending: true })

  if (eventsError) {
    return NextResponse.json({ error: 'Failed to fetch events' }, { status: 500 })
  }

  const ical = buildICalFeed(events ?? [])

  return new Response(ical, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="scholarcal.ics"',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  })
}
