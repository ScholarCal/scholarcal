import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { assertValidTransition } from '@/lib/bookings/stateMachine'
import { buildCounterProposal } from '@/lib/agent/counterProposal'
import { DEFAULT_SCHEDULING_PREFERENCES, loadSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'

export const dynamic = 'force-dynamic'

/**
 * "Propose another time": answers a proposal with times the owner is free.
 *
 * The slots are computed here rather than asked for, because the whole point is
 * that the person pressing the button does not want to go and find times by
 * hand — that was already possible by declining and starting over.
 *
 * Returns candidate slots only. The client sends its chosen slot through
 * /respond, which owns the paired-agent mirror and notification lifecycle.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> | { id: string } }) {
  const params = await context.params
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  const { supabase, user } = auth

  const negotiationId = params.id

  // Platform messages have no booking row. Resolve the recipient from the
  // session and derive duration and excluded times from their pending offer.
  const platform = new URL(request.url).searchParams.get('source') === 'platform'
  let excluded: { start_time: string }[] = []
  let negotiation
  if (platform) {
    const { data: profile } = await (supabase as any).from('agent_profiles')
      .select('id').eq('user_id', user.id).maybeSingle()
    if (!profile) return NextResponse.json({ error: 'Profile unavailable' }, { status: 404 })
    const { data: settings } = await (supabase as any).from('user_settings')
      .select('timezone').eq('user_id', user.id).maybeSingle()
    const { data: offer } = await (supabase as any).from('agent_messages')
      .select('payload').eq('id', params.id).eq('to_agent_id', profile.id).eq('status', 'pending')
      .in('message_type', ['meeting_proposal', 'counter_proposal']).maybeSingle()
    const times = offer?.payload?.proposedTimes ?? offer?.payload?.alternativeTimes
    if (Array.isArray(times)) {
      const valid = times.filter(t => t && Date.parse(t.end) > Date.parse(t.start))
      excluded = valid.map(t => ({ start_time: t.start }))
      if (valid.length) negotiation = { status: 'proposed', timezone: settings?.timezone,
        duration_minutes: (Date.parse(valid[0].end) - Date.parse(valid[0].start)) / 60000 }
    }
  } else {
    const { data } = await (supabase as any).from('agent_booking_negotiations')
      .select('id,status,duration_minutes,timeframe_start,timeframe_end,timezone')
      .eq('id', negotiationId).eq('owner_user_id', user.id).maybeSingle()
    negotiation = data
  }

  if (!negotiation) {
    return NextResponse.json({ error: 'Negotiation not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  const transition = assertValidTransition(negotiation.status, 'counter')
  if (!transition.valid) {
    return NextResponse.json({ error: transition.error, code: transition.code }, { status: 409 })
  }

  const timezone = typeof negotiation.timezone === 'string' && negotiation.timezone.trim()
    ? negotiation.timezone.trim()
    : 'UTC'
  const durationMinutes = Number(negotiation.duration_minutes) || 30

  // A counter is only useful inside a window; fall back to the next fortnight
  // when the negotiation never carried one.
  const now = new Date()
  const timeframe = {
    start: negotiation.timeframe_start ?? now.toISOString(),
    end: negotiation.timeframe_end ?? new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString(),
  }

  const [{ data: ownEvents, error: ownError }, { data: externalEvents, error: externalError }, { data: existingCandidates }] = await Promise.all([
    (supabase as any).from('user_events')
      .select('start_time, end_time, all_day, status')
      .eq('user_id', user.id)
      .gte('end_time', timeframe.start)
      .lte('start_time', timeframe.end),
    (supabase as any).from('external_events')
      .select('start_time, end_time, all_day')
      .eq('user_id', user.id)
      .gte('end_time', timeframe.start)
      .lte('start_time', timeframe.end),
    platform ? { data: excluded } : (supabase as any).from('agent_booking_candidates')
      .select('start_time')
      .eq('negotiation_id', negotiationId),
  ])

  if (ownError || externalError) return NextResponse.json({ error: 'Availability unavailable' }, { status: 503 })

  // Working hours and buffer are the owner's own; a counter must not offer
  // times they would have refused had the sender proposed them.
  const preferences = await loadSchedulingPreferences(supabase, user.id)
    .catch(() => DEFAULT_SCHEDULING_PREFERENCES)

  const slots = buildCounterProposal({
    busy: [...(ownEvents ?? []).filter((event: { status: string }) => event.status !== 'agent_job'), ...(externalEvents ?? [])],
    timezone,
    durationMinutes,
    timeframe,
    now,
    maxSlots: 3,
    bufferMinutes: preferences.bufferMinutes,
    dayStartHour: preferences.dayStartHour,
    dayEndHour: preferences.dayEndHour,
    // Offering a time the sender already offered is an accept, written confusingly.
    exclude: existingCandidates ?? [],
  })

  if (slots.length === 0) {
    return NextResponse.json({
      error: 'No free times in the window they asked about. Decline, or add availability first.',
      code: 'NO_FREE_SLOTS',
    }, { status: 409 })
  }

  return NextResponse.json({ success: true, code: 'SLOTS_SUGGESTED', slots })
}
