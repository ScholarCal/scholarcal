import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { deliverSms } from '@/lib/notifications/deliverSms'
import { evaluateSmsConsent, SMS_BLOCK_MESSAGES } from '@/lib/notifications/smsConsent'
import { composeSms } from '@/lib/notifications/smsMessage'

export const dynamic = 'force-dynamic'

const testSmsSchema = z.object({
  body: z.string().min(1).max(400).optional(),
})

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()

  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const rawBody = await request.json().catch(() => ({}))
  const parsed = testSmsSchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  const bodyText = parsed.data.body ?? 'ScholarCal test SMS: notifications are configured correctly.'

  const settingsResult = await (supabase as any)
    .from('user_settings')
    .select('phone_number,notify_sms,phone_verified_at,sms_opt_out_at,sms_opt_in_at')
    .eq('user_id', user.id)
    .maybeSingle()

  if (settingsResult.error) {
    return NextResponse.json({ error: settingsResult.error.message, code: 'SETTINGS_FETCH_FAILED' }, { status: 500 })
  }

  const consent = evaluateSmsConsent(settingsResult.data)
  if (!consent.canSend) {
    return NextResponse.json({
      error: SMS_BLOCK_MESSAGES[consent.reason],
      code: `SMS_${consent.reason.toUpperCase()}`,
    }, { status: 409 })
  }

  // This endpoint is deliberately limited to the authenticated user's own
  // verified number. Accepting an arbitrary `to` would turn every account into
  // a way to spend the project's Twilio balance messaging strangers.
  const message = composeSms({
    title: 'Test SMS',
    body: bodyText,
    includeOptOut: !settingsResult.data?.sms_opt_in_at,
  })
  const result = await deliverSms(consent.phoneNumber, message.text)
  if (!result.success) {
    return NextResponse.json({ error: result.error ?? 'SMS delivery failed', code: 'SMS_SEND_FAILED' }, { status: 502 })
  }

  return NextResponse.json({
    success: true,
    to: consent.phoneNumber,
    provider_message_id: result.provider_message_id,
    message: 'Test SMS sent.',
  })
}
