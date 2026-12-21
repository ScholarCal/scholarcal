import { createHmac } from 'node:crypto'
import { requestIp } from '@/lib/invitations/invitationResponseTokens'

export type BookingBudgetAction = 'view' | 'book'
export type BookingBudgetResult = 'ok' | 'limited' | 'unavailable'

function digestSecret(): string | null {
  return process.env.BOOKING_LINK_RATE_LIMIT_SECRET?.trim()
    || process.env.INVITATION_RESPONSE_RATE_LIMIT_SECRET?.trim()
    || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
    || null
}

/** HMAC before persistence so neither the slug (a bearer link) nor the IP is stored. */
export function bookingRateLimitDigest(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('hex')
}

/**
 * Deployment-wide per-IP and per-link budget for the public booking routes
 * (BKL-004), backed by consume_booking_link_budget. Keyed on the requested
 * slug, not the link id, so probing unknown slugs spends budget too.
 */
export async function consumeBookingBudget(db: any, request: Request, slug: string, action: BookingBudgetAction): Promise<BookingBudgetResult> {
  const secret = digestSecret()
  if (!secret) return 'unavailable'
  try {
    const { data, error } = await db.rpc('consume_booking_link_budget', {
      p_action: action,
      p_link_digest: bookingRateLimitDigest(`slug:${slug}`, secret),
      p_ip_digest: bookingRateLimitDigest(`ip:${requestIp(request)}`, secret),
    })
    if (error) {
      console.error('[booking-links.rate-limit]', { action, code: error.code ?? 'UNKNOWN' })
      return 'unavailable'
    }
    return data === true ? 'ok' : 'limited'
  } catch {
    return 'unavailable'
  }
}
