import { createHmac } from 'node:crypto'
import { z } from 'zod'

export const INVITATION_LINK_UNAVAILABLE = {
  error: 'This invitation link is invalid or no longer available.',
  code: 'INVITATION_LINK_UNAVAILABLE',
} as const

export const invitationResponseSchema = z.object({
  token: z.string().min(1).max(512),
  response: z.enum(['accept', 'decline', 'reschedule']),
}).strict()

export type InvitationResponse = z.infer<typeof invitationResponseSchema>['response']

export function invitationResponseUrl(token: string, configuredOrigin?: string | null): string {
  const fallback = 'https://scholarcal.com'
  let origin = fallback
  try {
    const parsed = new URL(configuredOrigin?.trim() || fallback)
    if (parsed.protocol === 'https:' || parsed.hostname === 'localhost') origin = parsed.origin
  } catch {
    origin = fallback
  }
  return `${origin}/i/${encodeURIComponent(token)}`
}
/** HMAC before persistence so neither the bearer token nor source IP is stored. */
export function invitationRateLimitDigest(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('hex')
}

export function requestIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')?.trim()
    || 'unknown'
}
