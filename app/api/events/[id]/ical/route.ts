import { EventShares } from '@/lib/calendar/eventShare'
import { NextResponse } from 'next/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { createClient as createAuthClient } from '@/lib/supabase/server'
import { getSharedCalendarAccess } from '@/lib/sharedCalendars/access'
import { buildSingleEventICal } from '@/lib/calendar/ical'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

async function requireUser() {
  const supabase = await createAuthClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) {
    throw new Error('Unauthorized')
  }
  return user
}

function safeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[^\w\s-]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80)
  return cleaned || 'scholarcal-event'
}

export async function GET(
  _request: Request,
  { params }: { params: { id: string } },
) {
  try {
    const token = new URL(_request.url).searchParams.get('share')
    const user = token === null ? await requireUser() : null
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !serviceKey) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }

    const db = createServiceClient(supabaseUrl, serviceKey)
    if (!user) {
      const share = await new EventShares(db).resolve(token ?? '')
      if (!share || share.event.id !== params.id) return new Response(null, { status: 404 })
      return download(share.event)
    }
    const { data: event, error } = await db
      .from('user_events')
      .select('id,user_id,shared_calendar_id,title,description,location,start_time,end_time,status,all_day,created_at,updated_at,conference_link')
      .eq('id', params.id)
      .maybeSingle()

    if (error) {
      return NextResponse.json({ error: 'Failed to load event' }, { status: 500 })
    }
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    if (event.user_id !== user.id) {
      if (!event.shared_calendar_id) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }

      const access = await getSharedCalendarAccess(db, user.id, event.shared_calendar_id)
      if (!access) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    }

    return download(event)
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('Error generating event iCal export:', error)
    return NextResponse.json({ error: 'Failed to generate iCal export' }, { status: 500 })
  }
}


function download(event: Parameters<typeof buildSingleEventICal>[0] & { conference_link?: string | null }) {
  const ical = buildSingleEventICal({
    id: event.id,
    title: event.title,
    description: event.description,
    location: event.location,
    start_time: event.start_time,
    end_time: event.end_time,
    status: event.status,
    // RFC 5545 requires DTSTAMP; shared-link events carry no created_at.
    created_at: event.created_at ?? new Date().toISOString(),
    updated_at: event.updated_at,
    all_day: event.all_day,
    url: event.conference_link,
  })
  return new Response(ical, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${safeFilename(event.title)}.ics"`,
      'Cache-Control': 'no-store, max-age=0',
    },
  })
}
