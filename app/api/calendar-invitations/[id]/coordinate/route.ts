import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildCounterProposal } from '@/lib/agent/counterProposal'
import { DEFAULT_SCHEDULING_PREFERENCES, loadSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'
import { startOutboundA2ANegotiation } from '@/lib/a2a/outbound'

export const dynamic = 'force-dynamic'

const DEFAULT_SEARCH_DAYS = 14

/**
 * Where to look for replacement times. A fixed invitation's payload carries
 * only its original interval, which the organizer's own event occupies, so
 * searching inside it can never succeed: look across the next two weeks
 * instead. A flexible request always keeps its own window.
 */
function coordinationWindow(input: {
  reason: unknown
  payload: Record<string, unknown>
  now: Date
}): { start: string; end: string } {
  const fallback = {
    start: input.now.toISOString(),
    end: new Date(input.now.getTime() + DEFAULT_SEARCH_DAYS * 86_400_000).toISOString(),
  }
  if (input.reason === 'fixed_conflict') return fallback
  const start = typeof input.payload.timeframe_start === 'string' ? Date.parse(input.payload.timeframe_start) : NaN
  const end = typeof input.payload.timeframe_end === 'string' ? Date.parse(input.payload.timeframe_end) : NaN
  if (!Number.isFinite(start) || !Number.isFinite(end)) return fallback
  // A flexible request's window is the invitee's constraint: keep it even when
  // it is narrow or partly elapsed; slot generation then finds what fits, or
  // nothing (NO_FREE_SLOTS).
  const from = Math.max(start, input.now.getTime())
  return { start: new Date(from).toISOString(), end: new Date(Math.max(end, from)).toISOString() }
}

/**
 * "Coordinate": the organizer's own agent looks for a time that works for
 * both sides and sends it through the real A2A negotiation, rather than
 * leaving a `fixed_conflict`/`flexible_request` job sitting unresolved
 * forever. It only moves the organizer's OWN calendar, and only after they
 * are the one who triggered it — never the invitee's, and never silently.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth
  const { id } = await params

  const { data: invitation, error: invitationError } = await (supabase as any)
    .from('calendar_event_invitations')
    .select('id, sender_user_id, recipient_email, event_title, status')
    .eq('id', id)
    .eq('sender_user_id', user.id)
    .maybeSingle()
  if (invitationError) return NextResponse.json({ error: invitationError.message }, { status: 500 })
  if (!invitation) return NextResponse.json({ error: 'Invitation not found' }, { status: 404 })
  if (invitation.status !== 'negotiation_pending') {
    return NextResponse.json({ error: 'This invitation is not waiting on a negotiation.', code: 'NOT_NEGOTIATING' }, { status: 409 })
  }

  const { data: job, error: jobError } = await (supabase as any)
    .from('calendar_invitation_negotiation_jobs')
    .select('id, status, reason, negotiation_id, payload')
    .eq('invitation_id', id)
    .maybeSingle()
  if (jobError) return NextResponse.json({ error: jobError.message }, { status: 500 })
  if (!job) return NextResponse.json({ error: 'No negotiation is pending for this invitation.', code: 'NO_NEGOTIATION_JOB' }, { status: 404 })
  if (job.status !== 'pending') {
    return NextResponse.json({
      error: job.negotiation_id
        ? 'A negotiation is already under way for this invitation.'
        : `This negotiation is ${job.status} and cannot be coordinated again.`,
      code: 'NEGOTIATION_ALREADY_STARTED',
      negotiation_id: job.negotiation_id ?? null,
    }, { status: 409 })
  }

  const payload = (job.payload ?? {}) as Record<string, unknown>
  const timezone = typeof payload.timezone === 'string' && payload.timezone.trim() ? payload.timezone.trim() : 'UTC'
  const durationMinutes = Number(payload.duration_minutes) || 30
  const now = new Date()
  const searchWindow = coordinationWindow({ reason: job.reason, payload, now })
  const timeframe = searchWindow

  const [{ data: ownEvents, error: ownEventsError }, { data: externalEvents, error: externalEventsError }] = await Promise.all([
    (supabase as any).from('user_events')
      .select('start_time, end_time, all_day')
      .eq('user_id', user.id)
      .gte('end_time', timeframe.start)
      .lte('start_time', timeframe.end),
    (supabase as any).from('external_events')
      .select('start_time, end_time, all_day')
      .eq('user_id', user.id)
      .gte('end_time', timeframe.start)
      .lte('start_time', timeframe.end),
  ])

  // An unreadable calendar is not a free calendar: never offer times from it.
  if (ownEventsError || externalEventsError) {
    return NextResponse.json({
      error: 'Your calendar could not be read, so no times were offered. Try again.',
      code: 'AVAILABILITY_UNVERIFIED',
    }, { status: 503 })
  }

  const preferences = await loadSchedulingPreferences(supabase, user.id).catch(() => DEFAULT_SCHEDULING_PREFERENCES)

  const slots = buildCounterProposal({
    busy: [...(ownEvents ?? []), ...(externalEvents ?? [])],
    timezone,
    durationMinutes,
    timeframe,
    now,
    maxSlots: 3,
    bufferMinutes: preferences.bufferMinutes,
    dayStartHour: preferences.dayStartHour,
    dayEndHour: preferences.dayEndHour,
  })

  if (slots.length === 0) {
    return NextResponse.json({
      error: "No time in the requested window is free on your own calendar. Free up time first, or decline the invitation.",
      code: 'NO_FREE_SLOTS',
    }, { status: 409 })
  }

  const admin = createAdminClient()
  // Claim the job before contacting the invitee's agent. Two clicks (or two
  // tabs) must not open two negotiations and notify the invitee twice; only
  // the request that moves the job out of 'pending' may send.
  const { data: claimed, error: claimError } = await (admin as any)
    .from('calendar_invitation_negotiation_jobs')
    .update({ status: 'claimed', claimed_at: now.toISOString(), updated_at: now.toISOString() })
    .eq('id', job.id)
    .eq('status', 'pending')
    .is('negotiation_id', null)
    .select('id')
    .maybeSingle()
  if (claimError) return NextResponse.json({ error: claimError.message }, { status: 500 })
  if (!claimed) {
    return NextResponse.json({
      error: 'A negotiation is already under way for this invitation.',
      code: 'NEGOTIATION_ALREADY_STARTED',
      negotiation_id: null,
    }, { status: 409 })
  }
  const releaseClaim = () => (admin as any)
    .from('calendar_invitation_negotiation_jobs')
    .update({ status: 'pending', claimed_at: null, updated_at: new Date().toISOString() })
    .eq('id', job.id)
    .eq('status', 'claimed')
    .then(() => undefined, () => undefined)

  let started
  try {
    started = await startOutboundA2ANegotiation({
      db: supabase,
      serviceDb: admin,
      userId: user.id,
      targetEmail: invitation.recipient_email,
      request: { title: invitation.event_title, durationMinutes },
      proposedTimes: slots.map((slot) => ({ start: slot.start_time, end: slot.end_time })),
      timeframeStart: timeframe.start,
      timeframeEnd: timeframe.end,
    })
  } catch (cause) {
    // The proposal may already have reached the invitee's agent before this
    // failed (the outbound helper sends before it writes local rows). A retry
    // would send a second proposal under a new message id, so the job is
    // marked failed instead of being released for another attempt.
    await (admin as any)
      .from('calendar_invitation_negotiation_jobs')
      .update({
        status: 'failed',
        last_error: (cause instanceof Error ? cause.message : 'send failed').slice(0, 500),
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id)
      .eq('status', 'claimed')
      .then(() => undefined, () => undefined)
    return NextResponse.json({
      error: 'Coordinating with the invitee’s agent failed part-way, so it was not retried automatically. The proposal may already have reached them; check your agent negotiations before trying another way.',
      code: 'COORDINATE_SEND_FAILED',
    }, { status: 502 })
  }
  if (!started) {
    await releaseClaim()
    return NextResponse.json({
      error: 'The agent connection for this contact is no longer active.',
      code: 'PAIR_NOT_ACTIVE',
    }, { status: 409 })
  }

  // No write policy exists for this table from the authenticated role — only
  // the trigger functions and the service role may update a negotiation job.
  const { error: updateJobError } = await (admin as any)
    .from('calendar_invitation_negotiation_jobs')
    .update({ negotiation_id: started.negotiationId, status: 'negotiating', updated_at: new Date().toISOString() })
    .eq('id', job.id)
  if (updateJobError) return NextResponse.json({ error: updateJobError.message }, { status: 500 })

  return NextResponse.json({
    success: true,
    negotiation_id: started.negotiationId,
    proposed_slots: slots.length,
  })
}
