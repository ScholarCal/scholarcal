import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { finalizeNegotiationSchema } from '@/lib/bookings/schema'
import { assertValidTransition } from '@/lib/bookings/stateMachine'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = finalizeNegotiationSchema.safeParse({ ...(body ?? {}), negotiation_id: params.id })
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const payload = parsed.data

  // State machine guard
  const { data: negotiation } = await (supabase as any)
    .from('agent_booking_negotiations')
    .select('status, host_agent_id, guest_agent_id')
    .eq('id', payload.negotiation_id)
    .eq('owner_user_id', user.id)
    .maybeSingle()

  if (!negotiation) {
    return NextResponse.json({ error: 'Negotiation not found', code: 'NOT_FOUND' }, { status: 404 })
  }

  const transition = assertValidTransition(negotiation.status, 'finalize')
  if (!transition.valid) {
    return NextResponse.json({ error: transition.error, code: transition.code }, { status: 409 })
  }

  // Use atomic RPC to prevent TOCTOU race
  const { data: result, error: rpcError } = await (supabase as any)
    .rpc('finalize_booking_atomic', {
      p_negotiation_id: payload.negotiation_id,
      p_candidate_id: payload.candidate_id,
      p_owner_user_id: user.id,
      p_lock_ttl_seconds: payload.lock_ttl_seconds,
      p_require_conflict_check: payload.require_fresh_conflict_check,
      p_host_agent_id: negotiation.host_agent_id ?? 'host-agent',
      p_guest_agent_id: negotiation.guest_agent_id ?? 'guest-agent',
    })

  if (rpcError) {
    // Parse structured errors from the RPC function
    const msg = rpcError.message ?? ''
    if (msg.includes('CANDIDATE_NOT_FOUND')) {
      return NextResponse.json({ error: 'Candidate not found', code: 'CANDIDATE_NOT_FOUND' }, { status: 404 })
    }
    if (msg.includes('SLOT_CONFLICT')) {
      return NextResponse.json({ error: 'Slot conflict detected', code: 'SLOT_CONFLICT' }, { status: 409 })
    }
    return NextResponse.json({ error: rpcError.message, code: 'FINALIZE_FAILED' }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    code: 'NEGOTIATION_FINALIZED',
    data: { lock_id: result.lock_id, booking_id: result.booking_id },
  })
}
