import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  INVITATION_LINK_UNAVAILABLE,
  invitationRateLimitDigest,
  invitationResponseSchema,
  requestIp,
} from '@/lib/invitations/invitationResponseTokens'

export const dynamic = 'force-dynamic'

function json(body: unknown, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  })
}
export async function POST(request: Request) {
  const parsed = invitationResponseSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return json({ error: 'A token and valid response are required.', code: 'INVALID_REQUEST' }, 400)
  }

  const secret = process.env.INVITATION_RESPONSE_RATE_LIMIT_SECRET?.trim()
  if (!secret) return json({ error: 'Invitation responses are temporarily unavailable.' }, 503)

  let db: ReturnType<typeof createAdminClient>
  try {
    db = createAdminClient()
  } catch {
    return json({ error: 'Invitation responses are temporarily unavailable.' }, 503)
  }

  const tokenDigest = invitationRateLimitDigest(parsed.data.token, secret)
  const ipDigest = invitationRateLimitDigest(requestIp(request), secret)
  const { data: withinBudget, error: budgetError } = await (db as any).rpc(
    'consume_invitation_response_budget',
    { p_token_digest: tokenDigest, p_ip_digest: ipDigest },
  )
  if (budgetError) {
    console.error('[invitations.respond.rate-limit]', {
      code: budgetError.code,
      message: budgetError.message,
    })
    return json({ error: 'Invitation responses are temporarily unavailable.' }, 503)
  }
  if (withinBudget !== true) {
    return json(
      { error: 'Too many response attempts. Please wait a minute and try again.', code: 'RATE_LIMITED' },
      429,
      { 'Retry-After': '60' },
    )
  }

  const { data, error } = await (db as any).rpc(
    'respond_to_calendar_event_invitation_by_token',
    { p_token: parsed.data.token, p_response: parsed.data.response },
  )
  if (error) {
    if (error.code === 'P0002') return json(INVITATION_LINK_UNAVAILABLE, 410)
    if (error.code === '22023') {
      return json({ error: 'A valid response is required.', code: 'INVALID_RESPONSE' }, 400)
    }
    // Never log the database message here: future SQL must not accidentally
    // interpolate the bearer credential into application logs.
    console.error('[invitations.respond.transition]', { code: error.code ?? 'UNKNOWN' })
    return json({ error: 'The invitation response could not be saved.' }, 500)
  }

  const result = Array.isArray(data) ? data[0] : data
  if (!result || result.invitation_status === 'cancelled') {
    return json(INVITATION_LINK_UNAVAILABLE, 410)
  }

  return json({
    status: result.invitation_status,
    responded_at: result.responded_at,
    responded_via: result.responded_via,
    requires_negotiation: result.requires_negotiation === true,
  })
}
