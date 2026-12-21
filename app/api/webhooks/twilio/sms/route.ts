/**
 * POST /api/webhooks/twilio/sms — inbound SMS from Twilio.
 *
 * Twilio's Advanced Opt-Out already stops delivery at the carrier when someone
 * replies STOP, but it does not tell us. Without this endpoint our database
 * keeps believing SMS is on, keeps queueing jobs that will never arrive, and
 * keeps showing the user a settings toggle that is lying to them.
 *
 * Public by necessity and therefore signature-verified: the request changes
 * delivery state for a phone number, so knowing the URL must not be enough to
 * silence somebody else's reminders.
 *
 * Always answers 200 with empty TwiML once authenticated. Twilio retries
 * non-2xx responses, and a retry cannot fix "no user has that number" — that
 * is a settled outcome, not a transient failure.
 */

import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { resolveInboundSmsIntent } from '@/lib/notifications/smsConsent'
import {
  EMPTY_TWIML,
  parseTwilioFormBody,
  verifyTwilioSignature,
} from '@/lib/notifications/twilioSignature'

export const dynamic = 'force-dynamic'

function twiml(body: string = EMPTY_TWIML) {
  return new NextResponse(body, {
    status: 200,
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
  })
}

/**
 * The URL Twilio signed.
 *
 * Behind a proxy the incoming `request.url` is often the internal address, not
 * the public one Twilio was configured with, and the signature covers the URL.
 * An explicit override is the only reliable way to keep them equal.
 */
function publicWebhookUrl(request: Request): string {
  const configured = process.env.TWILIO_SMS_WEBHOOK_URL?.trim()
  if (configured) return configured
  const url = new URL(request.url)
  const forwardedHost = request.headers.get('x-forwarded-host')
  const forwardedProto = request.headers.get('x-forwarded-proto')
  if (forwardedHost) {
    url.host = forwardedHost
    url.protocol = `${forwardedProto ?? 'https'}:`
  }
  return url.toString()
}

export async function POST(request: Request) {
  const rawBody = await request.text()
  const params = parseTwilioFormBody(rawBody)

  const authentic = verifyTwilioSignature({
    authToken: process.env.TWILIO_AUTH_TOKEN,
    signature: request.headers.get('x-twilio-signature'),
    url: publicWebhookUrl(request),
    params,
  })
  if (!authentic) {
    // Deliberately terse: a forged request learns nothing about why it failed.
    return NextResponse.json({ error: 'Invalid signature' }, { status: 403 })
  }

  const from = String(params.From ?? '').trim()
  // Twilio's own classification wins over our keyword list — see
  // resolveInboundSmsIntent. HELP is included here only to be excluded below:
  // it is a question, not a change of consent.
  const intent = resolveInboundSmsIntent(params)
  if (!from || intent === 'none' || intent === 'help') return twiml()

  const db = createAdminClient()

  // Match on the number, not a session — an inbound SMS carries no identity
  // beyond the sender. Numbers are unique per user in practice; if more than
  // one row matched, applying to all of them is still the correct response to
  // "this handset asked to stop".
  const { data: rows, error } = await (db as any)
    .from('user_settings')
    .select('user_id')
    .eq('phone_number', from)
  if (error || !rows?.length) return twiml()

  const now = new Date().toISOString()
  const patch = intent === 'opt_out'
    ? { sms_opt_out_at: now, notify_sms: false }
    // START only clears the opt-out. It deliberately leaves notify_sms alone:
    // the user asked to stop being blocked, not to resume every reminder they
    // had previously configured, and silently flipping their toggle back on
    // would be us deciding that for them.
    : { sms_opt_out_at: null, sms_opt_in_at: now }

  await (db as any)
    .from('user_settings')
    .update(patch)
    .in('user_id', rows.map((row: { user_id: string }) => row.user_id))

  return twiml()
}
