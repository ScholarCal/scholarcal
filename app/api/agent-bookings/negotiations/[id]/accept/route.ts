import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { acceptSlotSchema } from '@/lib/bookings/schema'
import { assertValidTransition } from '@/lib/bookings/stateMachine'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })

  const body = await request.json().catch(() => null)
  const parsed = acceptSlotSchema.safeParse({ ...(body ?? {}), negotiation_id: params.id })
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

  const transition = assertValidTransition(negotiation.status, 'accept')
  if (!transition.valid) {
    return NextResponse.json({ error: transition.error, code: transition.code }, { status: 409 })
  }

  await (supabase as any).from('agent_booking_candidates').update({ status: 'accepted' }).eq('id', payload.candidate_id)
  await (supabase as any).from('agent_booking_negotiations').update({ status: 'agreed', agreed_candidate_id: payload.candidate_id }).eq('id', payload.negotiation_id)
  await (supabase as any).from('agent_booking_messages').insert({
    negotiation_id: payload.negotiation_id,
    message_type: 'accept',
    from_agent_id: payload.by_agent_id,
    payload: { candidate_id: payload.candidate_id },
  })

  return NextResponse.json({ success: true, code: 'SLOT_ACCEPTED' })
}
