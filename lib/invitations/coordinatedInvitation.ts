/**
 * INV-012: an invitation the organizer chose to "Coordinate" already has
 * the organizer's event (and, for a recipient reschedule, the invitee's copy).
 * When the A2A negotiation it started is accepted, those events move to the
 * agreed time instead of a second event being created next to them, and the
 * invitation, participant and job are settled as accepted.
 */

import { syncEventReminderQueue, normalizeReminderSchedule } from '@/lib/notifications/reminderQueue'
import { propagateProviderReplicaMutation } from '@/lib/scheduling/providerDestinations'

type Db = { from: (table: string) => any }

const LIVE_INVITATION_STATUSES = new Set(['pending', 'accepted', 'negotiation_pending'])

export type CoordinatedInvitation = {
  jobId: string
  invitationId: string
  participantId: string | null
  senderUserId: string
  recipientUserId: string
  senderEventId: string | null
  recipientEventId: string | null
}

/** The invitation whose Coordinate started this (organizer-side) negotiation, if any. */
export async function findCoordinatedInvitation(db: Db, organizerNegotiationId: string): Promise<CoordinatedInvitation | null> {
  const { data: job } = await db.from('calendar_invitation_negotiation_jobs')
    .select('id, invitation_id, participant_id, sender_user_id, recipient_user_id, status')
    .eq('negotiation_id', organizerNegotiationId)
    .maybeSingle()
  if (!job || job.status === 'cancelled') return null

  const { data: invitation } = await db.from('calendar_event_invitations')
    .select('id, sender_event_id, status')
    .eq('id', job.invitation_id)
    .maybeSingle()
  if (!invitation || invitation.status === 'cancelled' || invitation.status === 'declined') return null

  // The organizer's event may also be the meeting for other invitees. Moving
  // it would silently move them too, so in that case the organizer gets a
  // separate event for this invitee's agreed time instead.
  let senderEventId: string | null = invitation.sender_event_id ?? null
  if (senderEventId) {
    const { data: siblings, error: siblingsError } = await db.from('calendar_event_invitations')
      .select('id, status')
      .eq('sender_event_id', senderEventId)
    const others = (siblings ?? []).filter((row: { id: string; status: string }) => (
      row.id !== invitation.id && LIVE_INVITATION_STATUSES.has(row.status)
    ))
    if (siblingsError || others.length > 0) senderEventId = null
  }

  let recipientEventId: string | null = null
  if (job.participant_id) {
    const { data: participant } = await db.from('calendar_event_participants')
      .select('id, recipient_event_id')
      .eq('id', job.participant_id)
      .maybeSingle()
    recipientEventId = participant?.recipient_event_id ?? null
  }

  return {
    jobId: job.id,
    invitationId: invitation.id,
    participantId: job.participant_id ?? null,
    senderUserId: job.sender_user_id,
    recipientUserId: job.recipient_user_id,
    senderEventId,
    recipientEventId,
  }
}

/**
 * Moves the user's existing event to the agreed time. Returns its id, or null
 * when the event is gone or cancelled (the caller then creates one).
 */
export async function moveEventToAgreedTime(db: Db, input: {
  userId: string
  eventId: string | null
  start: string
  end: string
}): Promise<string | null> {
  if (!input.eventId) return null
  const { data: event } = await db.from('user_events')
    .select('id, user_id, title, description, location, start_time, end_time, status, all_day, version, reminder_schedule, source, shared_calendar_id, color, recurrence_rule')
    .eq('id', input.eventId)
    .eq('user_id', input.userId)
    .maybeSingle()
  if (!event || event.status === 'canceled') return null

  const previous = { title: event.title, start_time: event.start_time, shared_calendar_id: event.shared_calendar_id ?? null }
  const version = (Number(event.version) || 1) + 1
  const patch = {
    start_time: input.start,
    end_time: input.end,
    all_day: false,
    version,
    updated_at: new Date().toISOString(),
  }
  const { error } = await db.from('user_events').update(patch).eq('id', event.id).eq('user_id', input.userId)
  if (error) throw new Error(error.message)
  const moved = { ...event, ...patch }

  await syncMovedEvent(db, moved, previous)
  return event.id as string
}

export async function syncMovedEvent(db: Db, moved: any, previous: { title: string; start_time: string; shared_calendar_id: string | null }) {
  const { user_id: userId, version } = moved
  // Moving the start cancels the old reminder jobs (DB trigger); plan them
  // again at the agreed time, as a normal edit does.
  await syncEventReminderQueue({
    db,
    event: moved,
    previous,
  }).catch((cause: unknown) => {
    console.error('[invitations.coordinate.reminderSync.error]', { eventId: moved.id, error: cause instanceof Error ? cause.message : String(cause) })
  })

  // Google / Outlook / CalDAV copies follow through the provider outbox.
  const { data: settings } = await db.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
  const reminderMinutes = normalizeReminderSchedule(moved.reminder_schedule).flatMap((entry) => (
    'offset_minutes' in entry ? [entry.offset_minutes] : []
  ))
  await propagateProviderReplicaMutation(db as any, {
    userId,
    commandId: `invitation-coordinate:${moved.id}:v${version}`,
    operation: 'update',
    event: moved,
    timezone: typeof settings?.timezone === 'string' && settings.timezone ? settings.timezone : 'America/New_York',
    color: moved.color ?? null,
    reminderMinutes,
  }).catch((cause: unknown) => {
    console.error('[invitations.coordinate.providerUpdate.error]', { eventId: moved.id, error: cause instanceof Error ? cause.message : String(cause) })
  })
}

/** Marks the invitation accepted at the agreed time and links both events. */
export async function settleCoordinatedInvitation(db: Db, input: {
  coordinated: CoordinatedInvitation
  senderEventId: string
  recipientEventId: string
  start: string
  end: string
}): Promise<void> {
  const now = new Date().toISOString()
  const { coordinated } = input
  if (coordinated.participantId) {
    await db.from('calendar_event_participants').update({
      sender_event_id: input.senderEventId,
      recipient_event_id: input.recipientEventId,
      state: 'acknowledged',
      updated_at: now,
    }).eq('id', coordinated.participantId)
  }
  await db.from('calendar_event_invitations').update({
    sender_event_id: input.senderEventId,
    status: 'accepted',
    proposed_start_time: input.start,
    proposed_end_time: input.end,
    responded_at: now,
  }).eq('id', coordinated.invitationId)
  await db.from('calendar_invitation_negotiation_jobs').update({
    status: 'completed',
    completed_at: now,
    updated_at: now,
  }).eq('id', coordinated.jobId)
}
