/**
 * GET /api/notifications/channels
 *
 * Per-channel readiness for the signed-in user: is it enabled, would it
 * actually deliver, and if not, what single thing would fix it.
 *
 * Exists so no screen has to guess. Before this, the settings page and the
 * event modal each decided independently what to offer, and both offered
 * channels that silently delivered nothing. The decision now lives in
 * lib/notifications/channelReadiness.ts; this route only gathers its inputs.
 */

import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { computeChannelReadiness } from '@/lib/notifications/channelReadiness'
import { hasGmailScope, hasMicrosoftMailScope } from '@/lib/integrations/scopeCheck'
import { twilioConfigFromEnv } from '@/lib/notifications/twilioConfig'

export const dynamic = 'force-dynamic'

const SETTINGS_COLUMNS =
  'notify_in_app, notify_push, notify_email, notify_sms, phone_number, phone_verified_at, sms_opt_out_at'

/** A mailbox we can actually send through, not merely a linked calendar. */
function mailCapable(rows: Array<{ provider: string | null; scopes: unknown; status?: string | null }>): boolean {
  return rows.some((row) => {
    if (row.status && row.status !== 'active') return false
    const scopes = Array.isArray(row.scopes)
      ? row.scopes as string[]
      : typeof row.scopes === 'string'
        ? row.scopes.split(/[\s,]+/).filter(Boolean)
        : null
    if (row.provider === 'google') return hasGmailScope(scopes)
    if (row.provider === 'microsoft') return hasMicrosoftMailScope(scopes)
    return false
  })
}

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const [settingsResult, subscriptionsResult, integrationsResult] = await Promise.all([
    (supabase as any).from('user_settings').select(SETTINGS_COLUMNS).eq('user_id', user.id).maybeSingle(),
    (supabase as any).from('notification_subscriptions').select('channel, provider, enabled').eq('user_id', user.id),
    (supabase as any).from('calendar_integrations').select('provider, scopes, status').eq('user_id', user.id),
  ])

  // A failed lookup must not be reported as "ready". Treating an unreadable
  // subscription table as "no devices" is the honest, conservative reading.
  const channels = computeChannelReadiness({
    settings: settingsResult?.data ?? null,
    pushSubscriptions: subscriptionsResult?.error ? [] : (subscriptionsResult?.data ?? []),
    emailProviderConnected: integrationsResult?.error
      ? false
      : mailCapable(integrationsResult?.data ?? []),
    serverConfig: {
      apnsConfigured: Boolean(process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID && process.env.APNS_PRIVATE_KEY && process.env.APNS_BUNDLE_ID),
      fcmConfigured: Boolean(process.env.FCM_SERVICE_ACCOUNT_JSON || (process.env.FCM_PROJECT_ID && process.env.FCM_CLIENT_EMAIL && process.env.FCM_PRIVATE_KEY)),
      webPushConfigured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
      // Shape-checked, not merely present: a malformed credential would
      // otherwise report SMS as ready and fail at send time. Sending is the
      // capability that matters here — webhook verification is an operator
      // concern, reported separately rather than blocking reminders.
      smsConfigured: twilioConfigFromEnv().capabilities.send,
    },
  })

  return NextResponse.json({ channels })
}
