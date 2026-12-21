import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { getGoogleConnection, writeEventToGoogle } from '@/lib/integrations/google'
import { withGoogleAuthRetry } from '@/lib/integrations/googleAuthRetry'
import { ensureFreshToken as ensureFreshMicrosoft, getMicrosoftConnection, writeEventToMicrosoft } from '@/lib/integrations/microsoft'
import { ensureFreshZoomToken } from '@/lib/integrations/zoom'

export const dynamic = 'force-dynamic'

const schema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(4000).optional().default(''),
  start_time: z.string().datetime(),
  end_time: z.string().datetime(),
  timezone: z.string().trim().min(1).max(100),
  provider: z.enum(['google', 'microsoft', 'zoom']),
  recipients: z.array(z.string().trim().email()).max(100).default([]),
  connection_ids: z.array(z.string().uuid()).max(100).default([]),
  idempotency_key: z.string().uuid(),
})

type Conference = {
  type: 'meet' | 'teams' | 'zoom'
  link: string
  id: string | null
  hostLink?: string | null
}

async function primaryCalendar(db: any, connectionId: string) {
  const { data, error } = await db.from('external_calendars').select('external_id')
    .eq('connection_id', connectionId).eq('sync_enabled', true)
    .order('is_primary', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return data?.external_id ?? null
}

async function createProviderMeeting(db: any, userId: string, input: z.infer<typeof schema>): Promise<Conference> {
  if (input.provider === 'google') {
    const saved = await getGoogleConnection(db, userId)
    if (!saved) throw new Error('Connect Google Calendar before creating a Google Meet meeting.')
    const calendarId = await primaryCalendar(db, saved.id) ?? 'primary'
    const result = await withGoogleAuthRetry(db, saved, connection => writeEventToGoogle(connection, calendarId, {
      title: input.title, description: input.description, startTime: input.start_time, endTime: input.end_time,
      timezone: input.timezone, attendees: input.recipients, addMeet: true, idempotencyKey: input.idempotency_key,
    }))
    if (!result.conferencing.conferenceLink) throw new Error(result.conferencing.error ?? 'Google Meet did not return a meeting link.')
    return { type: 'meet', link: result.conferencing.conferenceLink, id: result.conferencing.conferenceId }
  }

  if (input.provider === 'microsoft') {
    const saved = await getMicrosoftConnection(db, userId)
    if (!saved) throw new Error('Connect Microsoft 365 before creating a Teams meeting.')
    const connection = await ensureFreshMicrosoft(db, saved)
    const calendarId = await primaryCalendar(db, connection.id)
    if (!calendarId) throw new Error('No writable Microsoft calendar is available.')
    const result = await writeEventToMicrosoft(connection, calendarId, {
      title: input.title, description: input.description, startTime: input.start_time, endTime: input.end_time,
      timezone: input.timezone, attendees: input.recipients, addTeams: true, idempotencyKey: input.idempotency_key,
    })
    if (!result.conferencing.conferenceLink) throw new Error(result.conferencing.error ?? 'Microsoft Teams did not return a meeting link.')
    return { type: 'teams', link: result.conferencing.conferenceLink, id: result.conferencing.conferenceId }
  }

  const connection = await ensureFreshZoomToken(db, userId)
  const response = await fetch('https://api.zoom.us/v2/users/me/meetings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${connection.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: input.title,
      agenda: input.description,
      type: 2,
      start_time: input.start_time,
      duration: Math.max(1, Math.ceil((Date.parse(input.end_time) - Date.parse(input.start_time)) / 60_000)),
      timezone: input.timezone,
      settings: {
        join_before_host: false,
        waiting_room: true,
        meeting_invitees: input.recipients.map((email) => ({ email })),
      },
    }),
  })
  if (!response.ok) throw new Error(`Zoom meeting creation failed (${response.status}).`)
  const result = await response.json() as { id?: number; join_url?: string; start_url?: string }
  if (!result.join_url) throw new Error('Zoom did not return a join URL.')
  return { type: 'zoom', link: result.join_url, id: result.id ? String(result.id) : null, hostLink: result.start_url ?? null }
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  const input = parsed.data
  if (Date.parse(input.end_time) <= Date.parse(input.start_time)) {
    return NextResponse.json({ error: 'End time must be after start time.' }, { status: 400 })
  }
  const db = auth.supabase as any

  try {
    const conference = await createProviderMeeting(db, auth.user.id, input)
    const { data: event, error: eventError } = await db.from('user_events').insert({
      user_id: auth.user.id,
      title: input.title,
      description: input.description || null,
      start_time: input.start_time,
      end_time: input.end_time,
      location: conference.link,
      status: 'confirmed',
      color: '#3b82f6',
      all_day: false,
      conference_type: conference.type,
      conference_link: conference.link,
      conference_id: conference.id,
      conference_host_link: conference.hostLink ?? null,
      conference_metadata: { provider: input.provider, recipients: input.recipients.length },
      last_command_id: input.idempotency_key,
    }).select('id,title,start_time,end_time,conference_link').single()
    if (eventError || !event) throw new Error(eventError?.message ?? 'Could not save the ScholarCal event.')

    const invitationResults = await Promise.all(input.connection_ids.map(async (connectionId, index) => {
      const { error } = await db.rpc('create_calendar_event_invitation', {
        p_sender_event_id: event.id,
        p_contact_connection_id: connectionId,
        p_invitation_kind: 'fixed',
        p_timezone: input.timezone,
        p_message: `${input.title}\n${conference.link}`,
        p_duration_minutes: null,
        p_timeframe_start: null,
        p_timeframe_end: null,
        p_idempotency_key: `${input.idempotency_key}:recipient:${index}`,
      })
      return error?.message ?? null
    }))

    return NextResponse.json({
      success: true,
      event,
      conference,
      invitation_warnings: invitationResults.filter(Boolean),
    }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Meeting creation failed.'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
