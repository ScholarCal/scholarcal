/**
 * Verifying that an inbound webhook really came from Twilio.
 *
 * The STOP webhook has to be publicly reachable, and it changes delivery state
 * for a phone number. Without this check anyone who learns the URL can post
 * `From=<your number>&Body=STOP` and silence someone else's reminders, or post
 * `START` to undo a real opt-out. The signature is the only thing standing
 * between those two facts.
 *
 * Twilio's scheme (X-Twilio-Signature): take the full request URL, append each
 * POST parameter as key then value, sorted by key, with no separators; HMAC-SHA1
 * that string with the account's auth token; base64 the result.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Build the exact string Twilio signed.
 *
 * The URL must be the one Twilio was configured with, including scheme, host,
 * and any query string — a proxy that rewrites it will break verification,
 * which is why the caller passes it explicitly rather than reading the request.
 */
export function buildTwilioSignatureBase(url: string, params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], url)
}

export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  return createHmac('sha1', authToken)
    .update(Buffer.from(buildTwilioSignatureBase(url, params), 'utf8'))
    .digest('base64')
}

/**
 * Constant-time signature comparison.
 *
 * Returns false rather than throwing for every failure mode — a malformed
 * header is an unauthenticated request, not a server error, and a 500 here
 * would make Twilio retry a request that can never succeed.
 */
export function verifyTwilioSignature(input: {
  authToken: string | undefined
  signature: string | null | undefined
  url: string
  params: Record<string, string>
}): boolean {
  if (!input.authToken || !input.signature) return false
  const expected = computeTwilioSignature(input.authToken, input.url, input.params)
  const left = Buffer.from(expected, 'utf8')
  const right = Buffer.from(input.signature, 'utf8')
  if (left.length !== right.length) return false
  try {
    return timingSafeEqual(left, right)
  } catch {
    return false
  }
}

/** Flatten `application/x-www-form-urlencoded` into the map Twilio signed. */
export function parseTwilioFormBody(rawBody: string): Record<string, string> {
  const params: Record<string, string> = {}
  for (const [key, value] of new URLSearchParams(rawBody)) {
    // Twilio never sends repeated keys in webhooks; last write wins is fine
    // and matches how their own helper libraries behave.
    params[key] = value
  }
  return params
}

/** Minimal empty TwiML — acknowledges without sending an auto-reply. */
export const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'
