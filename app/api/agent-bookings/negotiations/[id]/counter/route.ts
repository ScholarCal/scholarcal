import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { counterSlotsSchema } from '@/lib/bookings/schema'
import { assertValidTransition } from '@/lib/bookings/stateMachine'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const parsed = counterSlotsSchema.safeParse({ ...(body ?? {}), negotiation_id: params.id })
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })

  const payload = parsed.data

  // State machine guard
  const { data: negotiation } = await (supabase as any)
    .from('agent_booking_negotiations')
    .select('status')
    .eq('id', payload.negotiation_id)
    .eq('owner_user_id', user.id)
    .maybeSingle()

  if (!negotiation) {
    return NextResponse.json({ error: 'Negotiation not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  const transition = assertValidTransition(negotiation.status, 'counter')
  if (!transition.valid) {
    return NextResponse.json({ error: transition.error, code: transition.code }, { status: 409 })
  }

  const rows = payload.slots.map((slot, idx) => ({
    negotiation_id: payload.negotiation_id,
    proposed_by_agent_id: payload.by_agent_id,
    start_time: slot.start_time,
    end_time: slot.end_time,
    timezone: slot.timezone,
    rank: idx,
    status: 'proposed',
  }))

  await (supabase as any).from('agent_booking_candidates').insert(rows)
  await (supabase as any).from('agent_booking_messages').insert({
    negotiation_id: payload.negotiation_id,
    message_type: 'counter',
    from_agent_id: payload.by_agent_id,
    payload: { slot_count: payload.slots.length },
    note: payload.note ?? null,
  })
  await (supabase as any).from('agent_booking_negotiations').update({ status: 'countered' }).eq('id', payload.negotiation_id).eq('owner_user_id', user.id)

  return NextResponse.json({ success: true, code: 'SLOTS_COUNTERED' })
}
