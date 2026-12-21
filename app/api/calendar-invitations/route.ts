import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  CALENDAR_INVITATION_STATUSES,
  calendarInvitationErrorStatus,
  createCalendarInvitationSchema,
  toCalendarInvitationView,
  type CalendarInvitationRow,
  type CalendarInvitationStatus,
  type NegotiationJobSummary,
} from '@/lib/invitations/calendarInvitations'
import { enqueueContactNotification } from '@/lib/notifications/contactNotifications'
import { invitationResponseUrl } from '@/lib/invitations/invitationResponseTokens'

export const dynamic = 'force-dynamic'

const invitationFields = [
  'id',
  'sender_user_id',
  'recipient_user_id',
  'sender_name',
  'sender_email',
  'recipient_name',
  'recipient_email',
  'invitation_kind',
  'status',
  'event_title',
  'event_description',
  'event_location',
  'event_color',
  'proposed_start_time',
  'proposed_end_time',
  'all_day',
  'timezone',
  'duration_minutes',
  'timeframe_start',
  'timeframe_end',
  'message',
  'created_at',
  'responded_at',
  'responded_via',
  'cancelled_at',
].join(', ')

/** Recipient-safe list; raw DIDs, user IDs, and sender-event IDs are omitted. */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const url = new URL(request.url)
  const direction = url.searchParams.get('direction') ?? 'incoming'
  const requestedStatus = url.searchParams.get('status') ?? 'pending'
  if (!['incoming', 'outgoing', 'all'].includes(direction)) {
    return NextResponse.json({ error: 'Invalid invitation direction' }, { status: 400 })
  }
  if (
    requestedStatus !== 'all'
    && !CALENDAR_INVITATION_STATUSES.includes(requestedStatus as CalendarInvitationStatus)
  ) {
    return NextResponse.json({ error: 'Invalid invitation status' }, { status: 400 })
  }

  let query = (supabase as any).from('calendar_event_invitations').select(invitationFields)
  if (direction === 'incoming') query = query.eq('recipient_user_id', user.id)
  else if (direction === 'outgoing') query = query.eq('sender_user_id', user.id)
  else query = query.or(`sender_user_id.eq.${user.id},recipient_user_id.eq.${user.id}`)
  if (requestedStatus !== 'all') query = query.eq('status', requestedStatus)

  const { data, error } = await query.order('created_at', { ascending: false }).limit(100)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const invitations = (data ?? []) as CalendarInvitationRow[]
  const ids = invitations.map((invitation) => invitation.id)
  let jobs: NegotiationJobSummary[] = []
  if (ids.length > 0) {
    const { data: jobRows, error: jobError } = await (supabase as any)
      .from('calendar_invitation_negotiation_jobs')
      .select('id, invitation_id, reason, status')
      .in('invitation_id', ids)
    if (jobError) return NextResponse.json({ error: jobError.message }, { status: 500 })
    jobs = (jobRows ?? []) as NegotiationJobSummary[]
  }

  const jobByInvitation = new Map(jobs.map((job) => [job.invitation_id, job]))
  return NextResponse.json({
    invitations: invitations.map((invitation) =>
      toCalendarInvitationView(invitation, user.id, jobByInvitation.get(invitation.id))),
  })
}

/** Create an invitation for the other participant in an active connection. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const parsed = createCalendarInvitationSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const input = parsed.data
  const { data, error } = await (supabase as any).rpc('create_calendar_event_invitation', {
    p_sender_event_id: input.sender_event_id,
    p_contact_connection_id: input.connection_id,
    p_invitation_kind: input.kind,
    p_timezone: input.timezone,
    p_message: input.message ?? null,
    p_duration_minutes: input.duration_minutes ?? null,
    p_timeframe_start: input.timeframe_start ?? null,
    p_timeframe_end: input.timeframe_end ?? null,
    p_idempotency_key: input.idempotency_key,
  })
  if (error) {
    return NextResponse.json(
      { error: error.message, code: error.code ?? 'INVITATION_CREATE_FAILED' },
      { status: calendarInvitationErrorStatus(error) },
    )
  }

  const result = Array.isArray(data) ? data[0] : data

  // The creation RPC returns the invitation receipt only. Read the
  // participant-owned invitation projection to construct the recipient push.
  if (result?.invitation_id) {
    try {
      const admin = createAdminClient()
      const { data: invitation, error: invitationError } = await (admin as any)
        .from('calendar_event_invitations')
        .select('id, recipient_user_id, sender_name, event_title, response_token')
        .eq('id', result.invitation_id)
        .eq('sender_user_id', user.id)
        .maybeSingle()
      if (invitationError) throw new Error(invitationError.message)
      if (invitation?.recipient_user_id) {
        const { data: recipientSettings, error: settingsError } = await (admin as any)
          .from('user_settings')
          .select('notify_in_app,notify_push,notify_email,notify_sms,phone_number,phone_verified_at,sms_opt_out_at')
          .eq('user_id', invitation.recipient_user_id)
          .maybeSingle()
        if (settingsError) throw new Error(settingsError.message)
        await enqueueContactNotification({
          type: 'calendar_invitation_received',
          target: { userId: invitation.recipient_user_id, entityId: invitation.id },
          peerName: invitation.sender_name
            || user.user_metadata?.full_name
            || user.email
            || 'Someone',
          detail: invitation.event_title || 'an event',
          actionUrl: invitation.response_token
            ? invitationResponseUrl(invitation.response_token, process.env.NEXT_PUBLIC_APP_URL)
            : undefined,
          recipient: recipientSettings ?? undefined,
        })
      }
    } catch (notificationError) {
      console.error('[invitations.notify] Failed to enqueue notification:', notificationError)
    }
  }

  return NextResponse.json({
    invitation: {
      id: result?.invitation_id,
      status: result?.invitation_status,
      kind: result?.invitation_kind,
    },
  }, { status: 201 })
}
