import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createNegotiationSchema } from '@/lib/bookings/schema'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = createNegotiationSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const payload = parsed.data
  const { data, error } = await (supabase as any)
    .from('agent_booking_negotiations')
    .insert({
      owner_user_id: user.id,
      host_agent_id: payload.host_agent_id,
      guest_agent_id: payload.guest_agent.agent_id,
      guest_endpoint: payload.guest_agent.endpoint ?? null,
      title: payload.title,
      duration_minutes: payload.duration_minutes,
      timeframe_start: payload.timeframe_start,
      timeframe_end: payload.timeframe_end,
      timezone: payload.timezone,
      constraints: payload.constraints,
      status: 'proposed',
      idempotency_key: payload.idempotency_key,
      expires_at: payload.timeframe_end,
    })
    .select('*')
    .single()

  if (error) {
    const isConflict = error.code === '23505'
    return NextResponse.json({ error: error.message, code: isConflict ? 'IDEMPOTENCY_CONFLICT' : 'NEGOTIATION_CREATE_FAILED' }, { status: isConflict ? 409 : 500 })
  }

  return NextResponse.json({ success: true, data })
}
