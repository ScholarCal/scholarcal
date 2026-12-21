import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { withGoogleAuthRetry } from '@/lib/integrations/googleAuthRetry'
import {
  getGoogleConnection,
  ensureFreshToken,
  writeEventToGoogle,
} from '@/lib/integrations/google'

export const dynamic = 'force-dynamic'

type PushRequestBody = {
  eventIds: string[]
  calendarId?: string
}

type PushResultItem = {
  eventId: string
  success: boolean
  googleEventId?: string
  htmlLink?: string
  error?: string
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let body: PushRequestBody
  try {
    body = (await request.json()) as PushRequestBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!Array.isArray(body.eventIds) || body.eventIds.length === 0) {
    return NextResponse.json({ error: 'eventIds required (non-empty array)' }, { status: 400 })
  }

  if (body.eventIds.length > 50) {
    return NextResponse.json({ error: 'Maximum 50 events per push' }, { status: 400 })
  }

  const targetCalendarId = body.calendarId ?? 'primary'

  // Get Google connection
  const connection = await getGoogleConnection(supabase, user.id)
  if (!connection) {
    return NextResponse.json(
      { error: 'Google Calendar not connected. Connect in Settings first.' },
      { status: 400 }
    )
  }

  let freshConnection
  try {
    freshConnection = await ensureFreshToken(supabase, connection)
  } catch (error) {
    const expired = error instanceof Error && error.message === 'GOOGLE_AUTH_EXPIRED'
    return NextResponse.json(
      { error: expired
        ? 'Google authorization is no longer valid. Reconnect Google in Settings.'
        : 'Google is temporarily unavailable. Please try again.' },
      { status: expired ? 401 : 503 }
    )
  }

  // Fetch the selected user_events
  const { data: events, error: eventsError } = await supabase
    .from('user_events')
    .select('id, title, description, location, start_time, end_time, all_day, status')
    .eq('user_id', user.id)
    .in('id', body.eventIds)

  if (eventsError) {
    return NextResponse.json(
      { error: 'Failed to fetch events', detail: eventsError.message },
      { status: 500 }
    )
  }

  if (!events || events.length === 0) {
    return NextResponse.json({ error: 'No matching events found' }, { status: 404 })
  }

  // Check which events are already mirrored to Google
  const { data: existingLinks } = await supabase
    .from('event_links')
    .select('user_event_id, external_event_id')
    .in('user_event_id', events.map((e) => e.id))
    .eq('link_type', 'mirror')

  const linkedExternalIds = Array.from(
    new Set((existingLinks ?? []).map((l) => l.external_event_id).filter(Boolean))
  )

  let googleExternalEventIds = new Set<string>()
  if (linkedExternalIds.length > 0) {
    const { data: linkedGoogleEvents } = await supabase
      .from('external_events')
      .select('id')
      .in('id', linkedExternalIds)
      .eq('provider', 'google')

    googleExternalEventIds = new Set((linkedGoogleEvents ?? []).map((e) => e.id))
  }

  const alreadyMirroredIds = new Set(
    (existingLinks ?? [])
      .filter((l) => googleExternalEventIds.has(l.external_event_id))
      .map((l) => l.user_event_id)
  )

  // Push each event to Google
  const results: PushResultItem[] = []

  for (const event of events) {
    if (alreadyMirroredIds.has(event.id)) {
      results.push({
        eventId: event.id,
        success: true,
        error: 'Already exported to Google',
      })
      continue
    }

    const normalizedStatus = String(event.status ?? '').trim().toLowerCase()
    if (normalizedStatus !== 'confirmed') {
      results.push({
        eventId: event.id,
        success: true,
        error: 'Skipped: only confirmed events can be mirrored',
      })
      continue
    }

    try {
      const writeResult = await withGoogleAuthRetry(supabase, freshConnection, fresh => writeEventToGoogle(fresh, targetCalendarId, {
        title: event.title,
        startTime: event.start_time,
        endTime: event.end_time,
        description: event.description,
        location: event.location,
        allDay: event.all_day ?? false,
        idempotencyKey: `push:${user.id}:${targetCalendarId}:${event.id}`,
      }))

      // Create mirror link to track the export
      // We need to find or create an external_events row for the Google event
      const { data: externalEvent } = await supabase
        .from('external_events')
        .upsert(
          {
            user_id: user.id,
            provider: 'google',
            external_calendar_id: targetCalendarId,
            external_event_id: writeResult.googleEventId,
            source_type: 'event',
            title: event.title,
            description: event.description,
            start_time: event.start_time,
            end_time: event.end_time,
            all_day: event.all_day ?? false,
            status: 'confirmed',
            source_metadata: {
              htmlLink: writeResult.htmlLink,
              pushedFromLocal: true,
            },
            content_hash: '',
            last_seen_at: new Date().toISOString(),
            is_stale: false,
          },
          { onConflict: 'user_id,provider,external_calendar_id,external_event_id' }
        )
        .select('id')
        .single()

      if (externalEvent) {
        await supabase
          .from('event_links')
          .upsert(
            {
              user_event_id: event.id,
              external_event_id: externalEvent.id,
              link_type: 'mirror',
            },
            { onConflict: 'user_event_id,external_event_id' }
          )
      }

      results.push({
        eventId: event.id,
        success: true,
        googleEventId: writeResult.googleEventId,
        htmlLink: writeResult.htmlLink,
      })
    } catch (err) {
      results.push({
        eventId: event.id,
        success: false,
        error: err instanceof Error ? err.message : 'Unknown error',
      })
    }
  }

  const pushed = results.filter((r) => r.success && r.googleEventId).length
  const skipped = results.filter((r) => r.success && !r.googleEventId).length
  const failed = results.filter((r) => !r.success).length

  return NextResponse.json({ results, pushed, skipped, failed })
}
