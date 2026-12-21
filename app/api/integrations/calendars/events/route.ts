import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  ensureFreshToken as ensureFreshGoogleToken,
  getGoogleConnection,
  writeEventToGoogle,
} from '@/lib/integrations/google'
import {
  ensureFreshToken as ensureFreshMicrosoftToken,
  getMicrosoftConnection,
  writeEventToMicrosoft,
} from '@/lib/integrations/microsoft'
import {
  ensureFreshToken as ensureFreshCalDavToken,
  getCalDavConnection,
  writeEventToCalDav,
} from '@/lib/integrations/caldav'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  calendar_id: z.string().uuid(),
  title: z.string().trim().min(1).max(500),
  start_time: z.string().datetime(),
  end_time: z.string().datetime(),
  description: z.string().max(10_000).nullable().optional(),
  location: z.string().max(500).nullable().optional(),
  all_day: z.boolean().optional(),
  timezone: z.string().min(1).max(100).optional(),
  command_id: z.string().uuid().optional(),
})

type Provider = 'google' | 'microsoft' | 'caldav'

function relatedIntegration(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) return (value[0] ?? {}) as Record<string, unknown>
  if (value && typeof value === 'object') return value as Record<string, unknown>
  return {}
}

function providerError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Calendar provider write failed'
  if (message.includes('AUTH_EXPIRED')) {
    return NextResponse.json({ error: 'Calendar connection expired. Reconnect it in Settings.' }, { status: 401 })
  }
  if (message.includes('WRITE_FORBIDDEN') || message.includes('PERMISSION_DENIED')) {
    return NextResponse.json({ error: 'This calendar does not allow event creation.' }, { status: 403 })
  }
  if (message.includes('CALENDAR_NOT_FOUND')) {
    return NextResponse.json({ error: 'Target calendar was not found.' }, { status: 404 })
  }
  return NextResponse.json({ error: message }, { status: 502 })
}

/** Create an event directly on a writable connected Google/Microsoft calendar. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }
  if (new Date(parsed.data.end_time) <= new Date(parsed.data.start_time)) {
    return NextResponse.json({ error: 'End time must be after start time' }, { status: 400 })
  }

  const { data: calendar, error: calendarError } = await (supabase as any)
    .from('external_calendars')
    .select(`
      id,
      connection_id,
      external_id,
      name,
      is_read_only,
      sync_enabled,
      calendar_integrations!inner(id,provider,status)
    `)
    .eq('id', parsed.data.calendar_id)
    .eq('user_id', user.id)
    .maybeSingle()

  if (calendarError) {
    return NextResponse.json({ error: 'Failed to load target calendar', detail: calendarError.message }, { status: 500 })
  }
  if (!calendar) return NextResponse.json({ error: 'Calendar not found' }, { status: 404 })

  const integration = relatedIntegration(calendar.calendar_integrations)
  const provider = integration.provider as Provider | undefined
  if (provider !== 'google' && provider !== 'microsoft' && provider !== 'caldav') {
    return NextResponse.json({ error: 'This calendar provider does not support event creation.' }, { status: 400 })
  }
  if (integration.status !== 'active') {
    return NextResponse.json({ error: 'Calendar connection is not active.' }, { status: 409 })
  }
  if (calendar.is_read_only === true) {
    return NextResponse.json({ error: 'This calendar is read-only.' }, { status: 403 })
  }
  if (calendar.sync_enabled === false) {
    return NextResponse.json({ error: 'Enable this calendar before creating events on it.' }, { status: 409 })
  }

  const eventPayload = {
    title: parsed.data.title,
    startTime: parsed.data.start_time,
    endTime: parsed.data.end_time,
    description: parsed.data.description ?? null,
    location: parsed.data.location ?? null,
    allDay: parsed.data.all_day ?? false,
    timezone: parsed.data.timezone,
    idempotencyKey: `${parsed.data.command_id ?? crypto.randomUUID()}:${calendar.id}:provider-create`,
  }

  try {
    let externalEventId: string
    let providerLink: string | null

    if (provider === 'google') {
      const connection = await getGoogleConnection(supabase, user.id)
      if (!connection || connection.id !== calendar.connection_id) {
        return NextResponse.json({ error: 'Google Calendar is not connected.' }, { status: 409 })
      }
      const fresh = await ensureFreshGoogleToken(supabase, connection)
      const result = await writeEventToGoogle(fresh, calendar.external_id, eventPayload)
      externalEventId = result.googleEventId
      providerLink = result.htmlLink ?? null
    } else if (provider === 'microsoft') {
      const connection = await getMicrosoftConnection(supabase, user.id)
      if (!connection || connection.id !== calendar.connection_id) {
        return NextResponse.json({ error: 'Microsoft Calendar is not connected.' }, { status: 409 })
      }
      const fresh = await ensureFreshMicrosoftToken(supabase, connection)
      const result = await writeEventToMicrosoft(fresh, calendar.external_id, eventPayload)
      externalEventId = result.microsoftEventId
      providerLink = result.webLink ?? null
    } else {
      const connection = await getCalDavConnection(supabase, user.id)
      if (!connection || connection.id !== calendar.connection_id) {
        return NextResponse.json({ error: 'CalDAV is not connected.' }, { status: 409 })
      }
      const fresh = await ensureFreshCalDavToken(supabase, connection)
      const result = await writeEventToCalDav(fresh, calendar.external_id, {
        title: parsed.data.title,
        startTime: parsed.data.start_time,
        endTime: parsed.data.end_time,
        description: parsed.data.description ?? null,
        location: parsed.data.location ?? null,
        allDay: parsed.data.all_day ?? false,
        timezone: parsed.data.timezone,
        recurrenceRule: null,
        idempotencyKey: parsed.data.command_id ?? crypto.randomUUID(),
      })
      externalEventId = result.externalEventId
      providerLink = result.webLink ?? null
    }

    const now = new Date().toISOString()
    const { data: storedEvent, error: storeError } = await (supabase as any)
      .from('external_events')
      .upsert({
        user_id: user.id,
        provider,
        external_calendar_id: calendar.external_id,
        external_event_id: externalEventId,
        source_type: 'event',
        title: parsed.data.title,
        description: parsed.data.description ?? null,
        location: parsed.data.location ?? null,
        start_time: parsed.data.start_time,
        end_time: parsed.data.end_time,
        all_day: parsed.data.all_day ?? false,
        timezone: parsed.data.timezone ?? null,
        status: 'confirmed',
        source_metadata: {
          providerLink,
          createdBy: 'extension',
          commandId: parsed.data.command_id ?? null,
        },
        content_hash: '',
        last_seen_at: now,
        is_stale: false,
        updated_at: now,
      }, { onConflict: 'user_id,provider,external_calendar_id,external_event_id' })
      .select('id')
      .single()

    if (storeError) {
      console.error('[calendar-provider-create] provider event created but cache failed', {
        userId: user.id,
        provider,
        externalEventId,
        error: storeError.message,
      })
      return NextResponse.json({
        success: true,
        warning: {
          code: 'PROVIDER_EVENT_CACHE_DEFERRED',
          message: 'Event was created, but it may take another sync to appear in ScholarCal.',
        },
        event: {
          id: externalEventId,
          externalEventId,
          provider,
          calendarId: calendar.id,
          calendarName: calendar.name,
          providerLink,
          operationId: parsed.data.command_id ?? null,
        },
      }, { status: 201 })
    }

    return NextResponse.json({
      success: true,
      event: {
        id: storedEvent?.id ?? externalEventId,
        externalEventId,
        provider,
        calendarId: calendar.id,
        calendarName: calendar.name,
        providerLink,
        operationId: parsed.data.command_id ?? null,
      },
    }, { status: 201 })
  } catch (error) {
    return providerError(error)
  }
}
