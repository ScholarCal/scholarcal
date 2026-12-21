import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { createNegotiationSchema } from '@/lib/bookings/schema'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:write')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const parsed = createNegotiationSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const payload = parsed.data
  const db = supabase as any

  const { data, error } = await db
    .from('agent_booking_negotiations')
    .insert({
      owner_user_id: auth.userId,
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
    return NextResponse.json(
      { error: error.message, code: isConflict ? 'IDEMPOTENCY_CONFLICT' : 'NEGOTIATION_CREATE_FAILED' }, 
      { status: isConflict ? 409 : 500 }
    )
  }

  return NextResponse.json({ success: true, data }, { status: 201 })
}
