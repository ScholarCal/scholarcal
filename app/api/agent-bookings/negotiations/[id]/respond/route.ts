import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { defaultScheduleForNewEvent, enqueueNewEventReminders } from '@/lib/notifications/newEventReminders'
import { assertValidTransition } from '@/lib/bookings/stateMachine'
import { findCoordinatedInvitation, moveEventToAgreedTime, settleCoordinatedInvitation } from '@/lib/invitations/coordinatedInvitation'

export const dynamic = 'force-dynamic'

const responseSchema = z.discriminatedUnion('decision', [
  z.object({
    decision: z.literal('accept'),
    candidateId: z.string().uuid(),
  }),
  z.object({
    decision: z.literal('decline'),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    decision: z.literal('counter'),
    start: z.string().datetime(),
    end: z.string().datetime(),
    timezone: z.string().min(1).max(120),
    note: z.string().trim().max(500).optional(),
  }),
])

type Candidate = {
  id: string
  start_time: string
  end_time: string
  timezone: string
}

async function ensureNegotiatedEvent(input: {
  db: ReturnType<typeof createAdminClient>
  userId: string
  commandKey: string
  title: string
  start: string
  end: string
}) {
  const lastCommandId = `a2a-negotiation:${input.commandKey}:user:${input.userId}`
  const { data: existing } = await (input.db as any).from('user_events')
    .select('id').eq('user_id', input.userId).eq('last_command_id', lastCommandId).maybeSingle()
  if (existing?.id) return existing.id as string

  // REM-012: the negotiated meeting takes the owner's default reminders.
  const reminderSchedule = await defaultScheduleForNewEvent(input.db, input.userId, { start_time: input.start, all_day: false })
  const { data, error } = await (input.db as any).from('user_events').insert({
    user_id: input.userId,
    title: input.title,
    description: null,
    location: null,
    start_time: input.start,
    end_time: input.end,
    status: 'confirmed',
    source: 'negotiation',
    all_day: false,
    reminder_schedule: reminderSchedule,
    last_command_id: lastCommandId,
  }).select('id,version').single()
  if (data?.id) {
    await enqueueNewEventReminders(input.db, {
      id: data.id as string,
      user_id: input.userId,
      title: input.title,
      start_time: input.start,
      end_time: input.end,
      all_day: false,
      status: 'confirmed',
      source: 'negotiation',
      version: (data.version as number | undefined) ?? 1,
      reminder_schedule: reminderSchedule,
    })
    return data.id as string
  }

  // A simultaneous response can win the unique command-id insert.
  const { data: recovered } = await (input.db as any).from('user_events')
    .select('id').eq('user_id', input.userId).eq('last_command_id', lastCommandId).maybeSingle()
  if (recovered?.id) return recovered.id as string
  throw new Error(error?.message ?? 'Failed to create the negotiated event')
}

async function mirrorPairedResponse(input: {
  userId: string
  negotiation: Record<string, any>
  inbound: Record<string, any> | null
  outbound: Record<string, any> | null
  decision: 'accept' | 'decline' | 'counter'
  candidate: Candidate | null
}) {
  const db = createAdminClient()
  const { data: task } = input.outbound
    ? { data: input.outbound }
    : await (db as any).from('a2a_outbound_tasks')
        .select('id,user_id,negotiation_id,remote_task_id,local_did,peer_did,status,response')
        .eq('remote_task_id', input.negotiation.id)
        .maybeSingle()
  if (!task) return

  const counterpartNegotiationId = input.outbound
    ? task.remote_task_id as string
    : task.negotiation_id as string
  const { data: counterpart } = await (db as any).from('agent_booking_negotiations')
    .select('id,owner_user_id,title,status,host_agent_id,guest_agent_id')
    .eq('id', counterpartNegotiationId)
    .maybeSingle()
  if (!counterpart) return

  let counterpartCandidateId: string | null = null
  if (input.candidate) {
    const { data: existingCandidate } = await (db as any).from('agent_booking_candidates')
      .select('id')
      .eq('negotiation_id', counterpart.id)
      .eq('start_time', input.candidate.start_time)
      .eq('end_time', input.candidate.end_time)
      .maybeSingle()
    counterpartCandidateId = existingCandidate?.id ?? null
    if (!counterpartCandidateId) {
      const { data: inserted, error } = await (db as any).from('agent_booking_candidates').insert({
        negotiation_id: counterpart.id,
        proposed_by_agent_id: input.outbound ? task.local_did : task.peer_did,
        start_time: input.candidate.start_time,
        end_time: input.candidate.end_time,
        timezone: input.candidate.timezone,
        status: 'proposed',
        rank: 0,
      }).select('id').single()
      if (error) throw new Error(error.message)
      counterpartCandidateId = inserted.id
    }
  }

  const remoteState = input.decision === 'accept'
    ? 'completed'
    : input.decision === 'decline'
      ? 'canceled'
      : 'input-required'
  const mirroredStatus = input.decision === 'accept'
    ? 'agreed'
    : input.decision === 'decline'
      ? 'canceled'
      : 'countered'

  const { error: counterpartError } = await (db as any).from('agent_booking_negotiations').update({
    status: mirroredStatus,
    ...(input.decision === 'accept' ? { agreed_candidate_id: counterpartCandidateId } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', counterpart.id)
  if (counterpartError) throw new Error(counterpartError.message)

  if (input.decision === 'accept' && counterpartCandidateId) {
    await (db as any).from('agent_booking_candidates')
      .update({ status: 'accepted' }).eq('id', counterpartCandidateId)
  }

  await (db as any).from('a2a_inbound_requests').update({
    task_state: remoteState,
    ...(remoteState !== 'input-required' ? { viewed_at: new Date().toISOString() } : {}),
    updated_at: new Date().toISOString(),
  }).eq('negotiation_id', counterpart.id)

  const response = {
    id: input.outbound ? counterpart.id : input.negotiation.id,
    contextId: String((input.negotiation.metadata as Record<string, unknown> | null)?.conversationId ?? input.negotiation.id),
    kind: 'task',
    status: { state: remoteState, timestamp: new Date().toISOString() },
    metadata: {
      negotiationStatus: mirroredStatus,
      agreedTimeStart: input.decision === 'accept' ? input.candidate?.start_time ?? null : null,
      agreedTimeEnd: input.decision === 'accept' ? input.candidate?.end_time ?? null : null,
      counterTimes: input.decision === 'counter' && input.candidate
        ? [{ start: input.candidate.start_time, end: input.candidate.end_time, timezone: input.candidate.timezone }]
        : undefined,
    },
  }
  await (db as any).from('a2a_outbound_tasks').update({
    status: remoteState,
    response,
    last_polled_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', task.id)

  if (input.decision === 'accept' && input.candidate) {
    const start = input.candidate.start_time
    const end = input.candidate.end_time
    // INV-012: a negotiation started by "Coordinate" on an invitation
    // moves the events that invitation already created instead of adding a
    // second event next to them. The outbound task's negotiation is always the
    // organizer's own.
    const coordinated = await findCoordinatedInvitation(db as any, task.negotiation_id as string)
    const placeEvent = async (userId: string, title: string) => {
      const existingEventId = coordinated
        ? userId === coordinated.senderUserId
          ? coordinated.senderEventId
          : userId === coordinated.recipientUserId ? coordinated.recipientEventId : null
        : null
      const moved = await moveEventToAgreedTime(db as any, { userId, eventId: existingEventId, start, end })
      return moved ?? ensureNegotiatedEvent({ db, userId, commandKey: task.id, title, start, end })
    }
    const [responderEventId, counterpartEventId] = await Promise.all([
      placeEvent(input.userId, input.negotiation.title),
      placeEvent(counterpart.owner_user_id, counterpart.title),
    ])
    if (coordinated) {
      const eventFor = (userId: string) => (userId === input.userId ? responderEventId : counterpartEventId)
      await settleCoordinatedInvitation(db as any, {
        coordinated,
        senderEventId: eventFor(coordinated.senderUserId),
        recipientEventId: eventFor(coordinated.recipientUserId),
        start,
        end,
      })
    }
  }

  const detail = input.decision === 'accept'
    ? `Accepted “${input.negotiation.title}”`
    : input.decision === 'decline'
      ? `Declined “${input.negotiation.title}”`
      : `Proposed a different time for “${input.negotiation.title}”`
  await (db as any).from('notification_queue').upsert({
    user_id: counterpart.owner_user_id,
    entity_type: 'booking',
    entity_id: counterpart.id,
    channel: 'in_app',
    title: 'Meeting proposal updated',
    body: detail,
    payload: {
      kind: 'a2a_scheduling_update',
      negotiation_id: counterpart.id,
      decision: input.decision,
      ...(input.decision === 'counter' && input.candidate && {
        proposal_start: input.candidate.start_time,
        proposal_end: input.candidate.end_time,
      }),
    },
    scheduled_for: new Date().toISOString(),
    status: 'sent',
    sent_at: new Date().toISOString(),
    idempotency_key: `a2a-response:${task.id}:${input.decision}:${input.candidate?.start_time ?? 'none'}`,
  }, { onConflict: 'idempotency_key', ignoreDuplicates: true })
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> | { id: string } }) {
  const params = await context.params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = responseSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const [{ data: inbound }, { data: outbound }] = await Promise.all([
    (supabase as any).from('a2a_inbound_requests')
      .select('id,local_did,peer_did,negotiation_id')
      .eq('user_id', user.id).eq('negotiation_id', params.id).eq('skill', 'schedule_meeting').maybeSingle(),
    (supabase as any).from('a2a_outbound_tasks')
      .select('id,user_id,negotiation_id,remote_task_id,local_did,peer_did,status,response')
      .eq('user_id', user.id).eq('negotiation_id', params.id).maybeSingle(),
  ])
  if (!inbound && !outbound) {
    return NextResponse.json({ error: 'Negotiation not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  const { data: negotiation, error: negotiationError } = await (supabase as any)
    .from('agent_booking_negotiations')
    .select('id,owner_user_id,host_agent_id,guest_agent_id,title,status,metadata')
    .eq('id', params.id).eq('owner_user_id', user.id).maybeSingle()
  if (negotiationError) {
    return NextResponse.json({ error: negotiationError.message, code: 'NEGOTIATION_FETCH_FAILED' }, { status: 500 })
  }
  if (!negotiation) {
    return NextResponse.json({ error: 'Negotiation not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  const move = negotiation.metadata?.pendingMove
  const last = negotiation.metadata?.lastMove
  if (move || (last && negotiation.status === 'agreed')) {
    const decision = parsed.data.decision
    const candidate = 'candidateId' in parsed.data ? parsed.data.candidateId : undefined
    if (!move && last.decision === decision && (decision === 'decline' || last.candidateId === candidate)) {
      return NextResponse.json({ success: true, status: 'agreed' })
    }
    if (!move || decision === 'counter' || move.sender === negotiation.id) {
      return NextResponse.json({ error: 'Only the recipient can answer this move' }, { status: 409 })
    }
    try {
      const { decidePairedMove } = await import('@/lib/a2a/pairedMove')
      await decidePairedMove(createAdminClient(), user.id, params.id, move.task, decision, candidate)
      return NextResponse.json({ success: true, status: 'agreed', decision })
    } catch {
      return NextResponse.json({ error: 'Could not resolve this move. Refresh the meeting.' }, { status: 409 })
    }
  }

  // Declining a stale proposal notification must never cancel an agreed meeting.
  if (parsed.data.decision === 'decline' && !['proposed', 'countered'].includes(negotiation.status)) {
    return NextResponse.json({ error: 'This proposal is closed.', code: 'INVALID_STATUS' }, { status: 409 })
  }
  const action = parsed.data.decision === 'decline' ? 'cancel' : parsed.data.decision
  const transition = assertValidTransition(negotiation.status, action)
  if (!transition.valid) {
    return NextResponse.json({ error: transition.error, code: transition.code }, { status: 409 })
  }

  const localAgentId = inbound?.local_did ?? outbound?.local_did ?? negotiation.host_agent_id
  let candidate: Candidate | null = null
  if (parsed.data.decision === 'accept') {
    const { data } = await (supabase as any).from('agent_booking_candidates')
      .select('id,start_time,end_time,timezone')
      .eq('id', parsed.data.candidateId).eq('negotiation_id', params.id).eq('status', 'proposed').maybeSingle()
    if (!data) return NextResponse.json({ error: 'Proposed time not found', code: 'CANDIDATE_NOT_FOUND' }, { status: 404 })
    candidate = data
    const { error } = await (supabase as any).from('agent_booking_candidates')
      .update({ status: 'accepted' }).eq('id', data.id).eq('negotiation_id', params.id)
    if (error) return NextResponse.json({ error: error.message, code: 'CANDIDATE_UPDATE_FAILED' }, { status: 500 })
  } else if (parsed.data.decision === 'counter') {
    if (Date.parse(parsed.data.end) <= Date.parse(parsed.data.start)) {
      return NextResponse.json({ error: 'The proposed end must be after the start.', code: 'INVALID_TIME_RANGE' }, { status: 400 })
    }
    const { data, error } = await (supabase as any).from('agent_booking_candidates').insert({
      negotiation_id: params.id,
      proposed_by_agent_id: localAgentId,
      start_time: parsed.data.start,
      end_time: parsed.data.end,
      timezone: parsed.data.timezone,
      status: 'proposed',
      rank: 0,
    }).select('id,start_time,end_time,timezone').single()
    if (error || !data) {
      return NextResponse.json({ error: error?.message ?? 'Could not save the proposed time', code: 'COUNTER_FAILED' }, { status: 500 })
    }
    candidate = data
  }

  const nextStatus = parsed.data.decision === 'accept'
    ? 'agreed'
    : parsed.data.decision === 'decline'
      ? 'canceled'
      : 'countered'
  const { error: updateError } = await (supabase as any).from('agent_booking_negotiations').update({
    status: nextStatus,
    ...(parsed.data.decision === 'accept' ? { agreed_candidate_id: candidate?.id } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', params.id).eq('owner_user_id', user.id)
  if (updateError) return NextResponse.json({ error: updateError.message, code: 'NEGOTIATION_UPDATE_FAILED' }, { status: 500 })

  await (supabase as any).from('agent_booking_messages').insert({
    negotiation_id: params.id,
    message_type: parsed.data.decision === 'decline' ? 'reject' : parsed.data.decision,
    from_agent_id: localAgentId,
    payload: candidate ? { candidate_id: candidate.id, start: candidate.start_time, end: candidate.end_time } : {},
    note: 'note' in parsed.data ? parsed.data.note ?? null : 'reason' in parsed.data ? parsed.data.reason ?? null : null,
  })
  await (supabase as any).from('a2a_inbound_requests').update({
    task_state: parsed.data.decision === 'accept' ? 'completed' : parsed.data.decision === 'decline' ? 'canceled' : 'input-required',
    viewed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('user_id', user.id).eq('negotiation_id', params.id)
  await (supabase as any).from('notification_queue').update({ status: 'read' })
    .eq('user_id', user.id).eq('channel', 'in_app').contains('payload', { negotiation_id: params.id })

  try {
    await mirrorPairedResponse({
      userId: user.id,
      negotiation,
      inbound: inbound ?? null,
      outbound: outbound ?? null,
      decision: parsed.data.decision,
      candidate,
    })
  } catch (error) {
    console.error('[a2a.response.mirror_failed]', {
      negotiationId: params.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  return NextResponse.json({
    success: true,
    code: parsed.data.decision === 'accept'
      ? 'MEETING_ACCEPTED'
      : parsed.data.decision === 'decline'
        ? 'MEETING_DECLINED'
        : 'MEETING_COUNTERED',
    status: nextStatus,
    candidate,
  })
}
