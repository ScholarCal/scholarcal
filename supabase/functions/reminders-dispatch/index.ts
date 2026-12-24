import { deliverSurface, surfaceKey, onePerInstallation, deviceJobCollapseId } from '../_shared/iosSurface.ts'
import { normalizePushPrivateKey, pushPresentation, applePushPayload, reminderPushText } from '../_shared/pushPresentation.ts'
import { APNS_HOSTS, apnsEnvironment, apnsSandboxFallbackEnabled, classifyFcmFailure, sendApnsWithFallback, summarizePushFanout, type ApnsAttempt } from '../_shared/pushTokenErrors.ts'
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2.49.1'
import { importPKCS8, SignJWT } from 'npm:jose@6.2.3'
import { composeReminderSms, evaluateSmsEligibility, type SmsDeliverySettings } from '../_shared/sms.ts'
import { liveActivityHeaders } from '../_shared/liveActivity.ts'
import { reconcileLiveActivities, countdownStarter } from '../_shared/liveActivityDispatch.ts'
import { DUPLICATE_REMINDER_CODE, findDuplicateReminderTwin } from '../_shared/reminderTwins.ts'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-internal-api-key',
}

type QuietHours = {
  enabled: boolean
  start: string
  end: string
}

type QueueRow = {
  id: string
  user_id: string
  channel: 'in_app' | 'push' | 'web_push' | 'email' | 'sms'
  title: string
  body: string
  payload: Record<string, unknown> | null
  attempts: number | null
  claim_token: string
  expires_at: string | null
}

type PushSubscription = {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

type StoredPushSubscription = {
  installation_id?: string | null
  updated_at?: string
  channel: 'web_push' | 'mobile_push'
  provider: 'webpush' | 'apns' | 'fcm' | 'onesignal' | null
  endpoint: string
  p256dh: string | null
  auth: string | null
}

type PushPayload = { title: string; body: string; data?: Record<string, unknown> | null }
type PushDeliveryResult = {
  success: boolean
  error: string | null
  provider_message_id: string | null
  disable_subscription?: boolean
  permanent?: boolean
  error_code?: string | null
}

function collapseId(payload: PushPayload) {
  const value = payload.data?.notification_job_id
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 64) : null
}

let cachedApnsJwt: { value: string; expiresAt: number } | null = null
let cachedFcmToken: { value: string; expiresAt: number } | null = null

function isAuthorized(req: Request): boolean {
  const authHeader = req.headers.get('authorization')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const internalApiKey = Deno.env.get('INTERNAL_API_KEY')

  return Boolean(
    (serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`) ||
    (internalApiKey && req.headers.get('x-internal-api-key') === internalApiKey)
  )
}

function parseTimeToMinutes(value: string): number {
  const [h, m] = value.split(':').map((part) => Number(part))
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

function isInQuietHours(now: Date, quietHours: QuietHours, timeZone: string): boolean {
  if (!quietHours.enabled) return false

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

  const parts = formatter.formatToParts(now)
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
  const current = hour * 60 + minute
  const start = parseTimeToMinutes(quietHours.start)
  const end = parseTimeToMinutes(quietHours.end)

  if (start === end) return false
  if (start < end) return current >= start && current < end
  return current >= start || current < end
}

function nextQuietHoursEnd(now: Date, quietHours: QuietHours, timeZone: string): Date | null {
  if (!isInQuietHours(now, quietHours, timeZone)) return null
  const minuteMs = 60_000
  let cursor = new Date(Math.floor(now.getTime() / minuteMs) * minuteMs + minuteMs)
  for (let checked = 0; checked <= 24 * 60; checked += 1) {
    if (!isInQuietHours(cursor, quietHours, timeZone)) return cursor
    cursor = new Date(cursor.getTime() + minuteMs)
  }
  return new Date(now.getTime() + 24 * 60 * minuteMs)
}

async function deliverWebPush(subscription: PushSubscription, payload: { title: string; body: string; data?: Record<string, unknown> | null }) {
  const vapidPublicKey = Deno.env.get('WEB_PUSH_VAPID_PUBLIC_KEY') ?? Deno.env.get('VAPID_PUBLIC_KEY')
  const vapidPrivateKey = Deno.env.get('WEB_PUSH_VAPID_PRIVATE_KEY') ?? Deno.env.get('VAPID_PRIVATE_KEY')
  const vapidSubject = Deno.env.get('WEB_PUSH_VAPID_SUBJECT') ?? Deno.env.get('VAPID_SUBJECT')

  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return { success: false, error: 'Missing VAPID configuration', provider_message_id: null }
  }

  try {
    const webpush = await import('npm:web-push@3.6.7')
    webpush.default.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey)
    const topic = collapseId(payload)?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)
    const response = await webpush.default.sendNotification(
      subscription as any,
      JSON.stringify({ ...payload, ...reminderPushText(payload) }),
      topic ? { topic } : undefined,
    )
    return {
      success: true,
      error: null,
      provider_message_id: response.headers?.get?.('x-request-id') ?? null,
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Push delivery failed',
      provider_message_id: null,
    }
  }
}

function normalizedPrivateKey(value: string) {
  return normalizePushPrivateKey(value)
}

async function getApnsJwt() {
  const now = Math.floor(Date.now() / 1000)
  if (cachedApnsJwt && cachedApnsJwt.expiresAt > now + 60) return cachedApnsJwt.value

  const keyId = Deno.env.get('APNS_KEY_ID')
  const teamId = Deno.env.get('APNS_TEAM_ID')
  const privateKey = Deno.env.get('APNS_PRIVATE_KEY')
  if (!keyId || !teamId || !privateKey) throw new Error('Missing APNs credentials')

  const key = await importPKCS8(normalizedPrivateKey(privateKey), 'ES256')
  const value = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(teamId)
    .setIssuedAt(now)
    .sign(key)
  cachedApnsJwt = { value, expiresAt: now + 50 * 60 }
  return value
}

/** One APNs request against one gateway (NTF-020 asks at most two). */
async function apnsRequest(target: 'production' | 'sandbox', token: string, headers: Record<string, string>, body: string): Promise<ApnsAttempt> {
  const response = await fetch(`${APNS_HOSTS[target]}/3/device/${encodeURIComponent(token)}`, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers,
    body,
  })
  if (response.ok) return { status: response.status, reason: null, id: response.headers.get('apns-id') }
  const parsed = await response.json().catch(() => ({})) as { reason?: string }
  return { status: response.status, reason: parsed.reason ?? null, id: null }
}

async function deliverApnsPush(token: string, payload: PushPayload): Promise<PushDeliveryResult> {
  try {
    const topic = Deno.env.get('APNS_BUNDLE_ID')
    if (!topic) throw new Error('Missing APNS_BUNDLE_ID')
    const authorization = await getApnsJwt()
    const environment = apnsEnvironment(Deno.env.get('APNS_ENVIRONMENT'))
    const collapse = deviceJobCollapseId(payload.data) ?? collapseId(payload)
    const headers = {
      authorization: `bearer ${authorization}`,
      'apns-topic': topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(pushPresentation(payload.data).expiration),
      'content-type': 'application/json',
      ...(collapse ? { 'apns-collapse-id': collapse } : {}),
    }
    const body = JSON.stringify(applePushPayload(payload))
    // NTF-020: a token production rejects as BadDeviceToken is asked once of
    // the development gateway (an Xcode build's token) before NTF-011 retires it.
    const outcome = await sendApnsWithFallback(
      (target) => apnsRequest(target, token, headers, body),
      environment,
      { fallback: apnsSandboxFallbackEnabled(Deno.env.get('APNS_SANDBOX_FALLBACK')) },
    )
    if (outcome.delivered) {
      return { success: true, error: null, provider_message_id: outcome.id }
    }
    // NTF-011: 410/Unregistered, and a BadDeviceToken no gateway accepts, retire the token.
    return {
      success: false,
      error: outcome.reason ?? `APNs returned HTTP ${outcome.status}`,
      provider_message_id: null,
      disable_subscription: outcome.failure.retireToken,
      permanent: outcome.failure.permanent,
      error_code: outcome.failure.code,
    }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'APNs delivery failed', provider_message_id: null }
  }
}

type FcmCredentials = { project_id: string; client_email: string; private_key: string }

// NTF-017: a Live Activity push (start/end) to an ActivityKit token.
async function deliverLiveActivityPush(token: string, payload: unknown, expiresAt?: number): Promise<{ ok: boolean; retireToken?: boolean }> {
  try {
    const bundle = Deno.env.get('APNS_BUNDLE_ID')
    if (!bundle) return { ok: false }
    const authorization = await getApnsJwt()
    const environment = apnsEnvironment(Deno.env.get('APNS_ENVIRONMENT'))
    const headers = { authorization: `bearer ${authorization}`, ...liveActivityHeaders(bundle, expiresAt) }
    const body = JSON.stringify(payload)
    // NTF-020: ActivityKit tokens from an Xcode build are development tokens too.
    const outcome = await sendApnsWithFallback(
      (target) => apnsRequest(target, token, headers, body),
      environment,
      { fallback: apnsSandboxFallbackEnabled(Deno.env.get('APNS_SANDBOX_FALLBACK')) },
    )
    if (outcome.delivered) return { ok: true }
    console.warn('[reminders-dispatch] live activity push failed', { status: outcome.status, reason: outcome.reason, code: outcome.failure.code })
    return { ok: false, retireToken: outcome.failure.retireToken }
  } catch (error) {
    console.warn('[reminders-dispatch] live activity push error', error instanceof Error ? error.message : error)
    return { ok: false }
  }
}

function getFcmCredentials(): FcmCredentials {
  const serviceAccount = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')
  if (serviceAccount) {
    const parsed = JSON.parse(serviceAccount) as Partial<FcmCredentials>
    if (parsed.project_id && parsed.client_email && parsed.private_key) return parsed as FcmCredentials
  }
  const project_id = Deno.env.get('FCM_PROJECT_ID')
  const client_email = Deno.env.get('FCM_CLIENT_EMAIL')
  const private_key = Deno.env.get('FCM_PRIVATE_KEY')
  if (!project_id || !client_email || !private_key) throw new Error('Missing FCM service-account credentials')
  return { project_id, client_email, private_key }
}

async function getFcmAccessToken(credentials: FcmCredentials) {
  const now = Math.floor(Date.now() / 1000)
  if (cachedFcmToken && cachedFcmToken.expiresAt > now + 60) return cachedFcmToken.value
  const key = await importPKCS8(normalizedPrivateKey(credentials.private_key), 'RS256')
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(credentials.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key)
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  const body = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error_description?: string }
  if (!response.ok || !body.access_token) throw new Error(body.error_description ?? 'FCM OAuth token exchange failed')
  cachedFcmToken = { value: body.access_token, expiresAt: now + Math.max(60, body.expires_in ?? 3600) }
  return body.access_token
}

async function deliverFcmPush(token: string, payload: PushPayload): Promise<PushDeliveryResult> {
  try {
    const credentials = getFcmCredentials()
    const accessToken = await getFcmAccessToken(credentials)
    const data = Object.fromEntries(Object.entries(payload.data ?? {}).map(([key, value]) => [
      key,
      typeof value === 'string' ? value : JSON.stringify(value),
    ]))
    const collapse = collapseId(payload)
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(credentials.project_id)}/messages:send`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: {
        token,
        notification: reminderPushText(payload),
        data,
        android: { priority: 'high', ...(collapse ? { collapse_key: collapse } : {}), ttl: `${pushPresentation(payload.data).ttl}s`, notification: { sound: 'default', channel_id: pushPresentation(payload.data).channelId } },
        apns: { ...(collapse ? { headers: { 'apns-collapse-id': collapse } } : {}), payload: applePushPayload(payload) },
      } }),
    })
    const body = await response.json().catch(() => ({})) as {
      name?: string
      error?: { status?: string; message?: string; details?: Array<{ errorCode?: string; fieldViolations?: Array<{ field?: string }> }> }
    }
    if (response.ok) return { success: true, error: null, provider_message_id: body.name ?? null }
    // NTF-011: UNREGISTERED, or INVALID_ARGUMENT naming the token, retires it.
    const failure = classifyFcmFailure(response.status, body)
    return {
      success: false,
      error: body.error?.message ?? `FCM returned HTTP ${response.status}`,
      provider_message_id: null,
      disable_subscription: failure.retireToken,
      permanent: failure.permanent,
      error_code: failure.code,
    }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'FCM delivery failed', provider_message_id: null }
  }
}

async function deliverPushSubscription(subscription: StoredPushSubscription, payload: PushPayload): Promise<PushDeliveryResult> {
  if (subscription.channel === 'mobile_push') {
    if (subscription.provider === 'apns') return deliverApnsPush(subscription.endpoint, payload)
    if (subscription.provider === 'fcm') return deliverFcmPush(subscription.endpoint, payload)
    return { success: false, error: 'Unsupported mobile push provider', provider_message_id: null, disable_subscription: true }
  }
  if (!subscription.p256dh || !subscription.auth) {
    return { success: false, error: 'Web push subscription keys are missing', provider_message_id: null, disable_subscription: true }
  }
  return deliverWebPush({
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.p256dh, auth: subscription.auth },
  }, payload)
}

async function deliverEmailReminder(userEmail: string, message: { title: string; body: string }) {
  const resendApiKey = Deno.env.get('RESEND_API_KEY')
  // send.scholarcal.com is the sending domain verified with Resend (DKIM/SPF
  // live in DNS); the old scholarcal.ai fallback is not a domain we send from,
  // so Resend would reject it whenever REMINDER_FROM_EMAIL is unset.
  const fromEmail = Deno.env.get('REMINDER_FROM_EMAIL') ?? 'ScholarCal <noreply@send.scholarcal.com>'
  // The From address is a no-reply on a send-only subdomain with no mailbox
  // behind it, so replies go to REMINDER_REPLY_TO when it is set. Omitted
  // entirely when unset rather than guessed at.
  const replyTo = Deno.env.get('REMINDER_REPLY_TO')?.trim()

  if (!resendApiKey) {
    return { success: false, error: 'Missing RESEND_API_KEY', provider_message_id: null }
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [userEmail],
        subject: message.title,
        text: message.body,
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
    })

    const data = await response.json().catch(() => ({})) as { id?: string; message?: string }
    if (!response.ok) {
      return { success: false, error: data.message ?? 'Email delivery failed', provider_message_id: null }
    }

    return { success: true, error: null, provider_message_id: data.id ?? null }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Email delivery failed',
      provider_message_id: null,
    }
  }
}

function notificationBodyWithActionUrl(body: string, payload: Record<string, unknown> | null) {
  const url = typeof payload?.url === 'string' ? payload.url.trim() : ''
  return url ? `${body}\n\nRespond: ${url}` : body
}

async function deliverSms(to: string, body: string) {
  const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID')
  const authToken = Deno.env.get('TWILIO_AUTH_TOKEN')
  const messagingServiceSid = Deno.env.get('TWILIO_MESSAGING_SERVICE_SID')
  const from = Deno.env.get('TWILIO_PHONE_NUMBER')

  if (!accountSid || !authToken || (!messagingServiceSid && !from)) {
    return { success: false, error: 'Missing Twilio configuration', provider_message_id: null }
  }

  try {
    const auth = btoa(`${accountSid}:${authToken}`)
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        To: to,
        Body: body,
        ...(messagingServiceSid ? { MessagingServiceSid: messagingServiceSid } : { From: from! }),
      }),
    })

    const data = await response.json().catch(() => ({})) as { sid?: string; message?: string }
    if (!response.ok) {
      return { success: false, error: data.message ?? 'SMS delivery failed', provider_message_id: null }
    }

    return { success: true, error: null, provider_message_id: data.sid ?? null }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'SMS delivery failed',
      provider_message_id: null,
    }
  }
}

function permanentConfigurationFailure(message: string) {
  const normalized = message.toLowerCase()
  return normalized.includes('missing')
    || normalized.includes('not configured')
    || normalized.includes('unsupported')
}

async function schedulerHeartbeat(
  phase: 'started' | 'completed' | 'failed',
  now: Date,
  metrics: Record<string, unknown> = {},
  errorMessage: string | null = null,
) {
  const { error } = await (supabase as any).rpc('heartbeat_notification_scheduler', {
    p_scheduler_id: 'edge-reminders-dispatch',
    p_phase: phase,
    p_metrics: metrics,
    p_error: errorMessage,
    p_now: now.toISOString(),
  })
  if (error) throw new Error(`Scheduler heartbeat failed: ${error.message}`)
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders })
  }
  if (!isAuthorized(req)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  const body = await req.json().catch(() => ({})) as { now_iso?: string; limit?: number; diagnostics?: string }
  if (body.diagnostics === 'push') {
    let apnsSigningReady = false
    try { await getApnsJwt(); apnsSigningReady = true } catch { /* Never return key material or parser input. */ }
    return new Response(JSON.stringify({
      apnsSigningReady,
      apnsTopicConfigured: Boolean(Deno.env.get('APNS_BUNDLE_ID')),
      apnsEnvironment: Deno.env.get('APNS_ENVIRONMENT') === 'sandbox' ? 'sandbox' : 'production',
      webPushConfigured: Boolean(Deno.env.get('VAPID_PUBLIC_KEY') && Deno.env.get('VAPID_PRIVATE_KEY')),
      fcmConfigured: Boolean(Deno.env.get('FCM_SERVICE_ACCOUNT_JSON') || Deno.env.get('FCM_PRIVATE_KEY')),
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  }
  const now = body.now_iso ? new Date(body.now_iso) : new Date()
  const limit = Number.isFinite(body.limit) ? Math.max(1, Math.min(500, Number(body.limit))) : 100
  const summary = {
    scanned: 0,
    processed: 0,
    sent: 0,
    retrying: 0,
    dead_letter: 0,
    expired: 0,
    deferred: 0,
    obsolete: 0,
    failed: 0,
  }

  try {
    await schedulerHeartbeat('started', now)
    const { data: claimed, error: claimError } = await (supabase as any).rpc('claim_notification_jobs', {
      p_worker_id: 'edge-reminders-dispatch',
      p_limit: limit,
      p_now: now.toISOString(),
      p_lease_seconds: 120,
    })
    if (claimError) throw new Error(`Notification claim failed: ${claimError.message}`)

    const rows = (claimed ?? []) as QueueRow[]
    summary.scanned = rows.length
    const userIds = [...new Set(rows.map((row) => row.user_id))]
    const settingsMap = new Map<string, {
      quiet_hours_enabled: boolean
      quiet_hours_start: string
      quiet_hours_end: string
      timezone: string
      notify_in_app?: boolean | null
      notify_push?: boolean | null
      notify_email?: boolean | null
      synced_event_reminders?: boolean | null
    } & SmsDeliverySettings>()
    const emailMap = new Map<string, string>()

    if (userIds.length) {
      const { data: settings, error: settingsError } = await (supabase as any)
        .from('user_settings')
        .select('user_id,quiet_hours_enabled,quiet_hours_start,quiet_hours_end,timezone,notify_in_app,notify_push,notify_email,phone_number,notify_sms,phone_verified_at,sms_opt_out_at,sms_opt_in_at,synced_event_reminders')
        .in('user_id', userIds)
      if (settingsError) throw new Error(`Settings lookup failed: ${settingsError.message}`)
      for (const setting of settings ?? []) settingsMap.set(setting.user_id, setting)

      // Addresses come from auth.users, not a public.profiles table — that table
      // does not exist in this project, and because this lookup used to run for
      // every batch and throw on failure, a single missing table took down ALL
      // reminder delivery, including in-app pings that never needed an address.
      //
      // Now: only when an email job is actually in the batch, and never fatal —
      // a lookup failure degrades the email channel rather than the whole run.
      const needsEmail = rows.some((row) => row.channel === 'email')
      if (needsEmail) {
        for (const userId of userIds) {
          try {
            const { data, error } = await (supabase as any).auth.admin.getUserById(userId)
            if (error) continue
            const address = data?.user?.email
            if (typeof address === 'string' && address) emailMap.set(userId, address)
          } catch (_error) {
            // Leave this user out; the email branch reports EMAIL_ADDRESS_MISSING.
          }
        }
      }
    }

    for (const row of rows) {
      const { data: claimIsCurrent, error: validationError } = await (supabase as any).rpc('notification_claim_is_current', {
        p_queue_id: row.id,
        p_claim_token: row.claim_token,
        p_now: now.toISOString(),
      })
      if (validationError) throw new Error(`Notification claim validation failed: ${validationError.message}`)
      if (!claimIsCurrent) {
        summary.processed++
        summary.obsolete++
        continue
      }

      // REM-013 safety net: a shared-calendar copy whose personal twin exists
      // is settled without delivery; only the personal copy reminds.
      let duplicate: { eventId: string; twinEventId: string } | null = null
      try {
        duplicate = await findDuplicateReminderTwin(supabase, row)
      } catch (error) {
        // Fail open: a duplicate reminder beats a missing one.
        console.warn('[reminders.dispatch.twin_lookup_failed]', {
          queueId: row.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      if (duplicate) {
        const { data: suppressedStatus, error: suppressError } = await (supabase as any).rpc('complete_notification_job', {
          p_queue_id: row.id,
          p_claim_token: row.claim_token,
          p_success: false,
          p_retryable: false,
          p_provider: row.channel,
          p_provider_message_id: null,
          p_error_code: DUPLICATE_REMINDER_CODE,
          p_error_message: `Same event is on your own calendar (${duplicate.twinEventId}); only that copy reminds`,
          p_now: now.toISOString(),
        })
        if (suppressError) throw new Error(`Notification settlement failed: ${suppressError.message}`)
        summary.processed++
        if (suppressedStatus === 'expired') summary.expired++
        else summary.dead_letter++
        summary.failed++
        continue
      }

      const settings = settingsMap.get(row.user_id)
      if (row.channel !== 'in_app' && settings?.quiet_hours_enabled) {
        const quietHours: QuietHours = {
          enabled: true,
          start: settings.quiet_hours_start || '22:00',
          end: settings.quiet_hours_end || '08:00',
        }
        const timezone = settings.timezone || 'UTC'
        let availableAt: Date | null = null
        try {
          availableAt = nextQuietHoursEnd(now, quietHours, timezone)
        } catch {
          availableAt = nextQuietHoursEnd(now, quietHours, 'UTC')
        }
        if (availableAt) {
          const { data: status, error: deferError } = await (supabase as any).rpc('defer_notification_job', {
            p_queue_id: row.id,
            p_claim_token: row.claim_token,
            p_available_at: availableAt.toISOString(),
            p_reason: `Quiet hours active until ${availableAt.toISOString()}`,
            p_now: now.toISOString(),
          })
          if (deferError) throw new Error(`Notification defer failed: ${deferError.message}`)
          summary.processed++
          if (status === 'expired') {
            summary.expired++
            summary.failed++
          } else {
            summary.deferred++
          }
          continue
        }
      }

      let success = true
      let retryable = false
      let provider: string | null = row.channel
      let providerMessageId: string | null = null
      let errorCode: string | null = null
      let deliveryError: string | null = null

      try {
        const masterEnabled = settings?.notify_in_app !== false
        const preferenceEnabled = row.channel === 'in_app'
          ? masterEnabled
          : row.channel === 'push' || row.channel === 'web_push'
            ? masterEnabled && settings?.notify_push === true
            : row.channel === 'email'
              ? masterEnabled && settings?.notify_email === true
              : masterEnabled
        const syncedSource = typeof row.payload?.source === 'string'
          && ['google', 'microsoft', 'canvas', 'caldav', 'ical', 'ical_subscription'].includes(row.payload.source)
        const syncedEventEnabled = settings?.synced_event_reminders !== false || !syncedSource

        if (!preferenceEnabled || !syncedEventEnabled) {
          success = false
          retryable = false
          errorCode = syncedEventEnabled
            ? 'NOTIFICATION_CHANNEL_DISABLED'
            : 'SYNCED_EVENT_REMINDERS_DISABLED'
          deliveryError = syncedEventEnabled
            ? 'This notification channel is disabled in Settings'
            : 'Reminders for synced calendar events are disabled in Settings'
        } else if (row.channel === 'push' || row.channel === 'web_push') {
          provider = 'push'
          const { data: subscriptions, error: subscriptionError } = await (supabase as any)
            .from('notification_subscriptions')
            .select('channel,provider,endpoint,p256dh,auth,installation_id,updated_at')
            .eq('user_id', row.user_id)
            .eq('enabled', true)
            .limit(20)
          if (subscriptionError) throw new Error(subscriptionError.message)
          if (!subscriptions?.length) {
            success = false
            retryable = false
            errorCode = 'PUSH_PERMISSION_REQUIRED'
            deliveryError = 'No active push subscriptions found'
          } else {
            const results: PushDeliveryResult[] = []
            for (const subscription of onePerInstallation<StoredPushSubscription>(subscriptions)) {
              const key = surfaceKey(row.id, row.payload)
              const result = await deliverSurface(supabase, row.user_id, subscription, key, () => deliverPushSubscription(subscription as StoredPushSubscription, {
                title: row.title,
                body: row.body,
                data: { ...(row.payload ?? {}), notification_job_id: row.id, expires_at: row.expires_at },
              }), countdownStarter(supabase, deliverLiveActivityPush, row, now.getTime(), key))
              if (result.disable_subscription) {
                // NTF-011: retire the dead token so later jobs skip it; the app
                // re-registers on its next launch and the upsert re-enables it.
                const { error: retireError } = await (supabase as any)
                  .from('notification_subscriptions')
                  .update({ enabled: false })
                  .eq('user_id', row.user_id)
                  .eq('endpoint', subscription.endpoint)
                  .eq('provider', subscription.provider)
                if (retireError) console.error('[reminders-dispatch] failed to retire push subscription', { userId: row.user_id, provider: subscription.provider, code: result.error_code, error: retireError.message })
                else console.info('[reminders-dispatch] retired dead push token', { userId: row.user_id, provider: subscription.provider, code: result.error_code })
              }
              results.push(result)
            }
            const outcome = summarizePushFanout(results, permanentConfigurationFailure)
            success = outcome.success
            providerMessageId = providerMessageId ?? outcome.providerMessageId
            if (!outcome.success) {
              retryable = outcome.retryable
              errorCode = outcome.errorCode
              deliveryError = outcome.errorMessage
            }
          }
        } else if (row.channel === 'email') {
          provider = 'resend'
          const email = emailMap.get(row.user_id)
          if (!email) {
            success = false
            errorCode = 'EMAIL_ADDRESS_MISSING'
            deliveryError = 'No email found for user'
          } else {
            const result = await deliverEmailReminder(email, {
              title: row.title,
              body: notificationBodyWithActionUrl(row.body, row.payload),
            })
            success = result.success
            providerMessageId = result.provider_message_id
            deliveryError = result.error
            retryable = !result.success && !permanentConfigurationFailure(result.error ?? '')
            if (!result.success) errorCode = 'EMAIL_PROVIDER_FAILED'
          }
        } else if (row.channel === 'sms') {
          provider = 'twilio'
          // Consent is checked again after claiming, immediately before send.
          // A queued job predates a possible STOP and is never permission.
          const consent = evaluateSmsEligibility(settings)
          if (!consent.canSend) {
            success = false
            retryable = false
            errorCode = `SMS_${consent.code}`
            deliveryError = consent.message
          } else {
            const message = composeReminderSms({
              title: row.title,
              body: row.body,
              url: typeof row.payload?.url === 'string' ? row.payload.url : null,
              includeOptOut: !settings?.sms_opt_in_at,
            })
            const result = await deliverSms(consent.phoneNumber, message)
            success = result.success
            providerMessageId = result.provider_message_id
            deliveryError = result.error
            retryable = !result.success && !permanentConfigurationFailure(result.error ?? '')
            if (!result.success) errorCode = 'SMS_PROVIDER_FAILED'
          }
        }
      } catch (error) {
        success = false
        retryable = true
        errorCode = 'DELIVERY_ADAPTER_ERROR'
        deliveryError = error instanceof Error ? error.message : 'Delivery adapter failed'
      }

      const { data: finalStatus, error: completionError } = await (supabase as any).rpc('complete_notification_job', {
        p_queue_id: row.id,
        p_claim_token: row.claim_token,
        p_success: success,
        p_retryable: retryable,
        p_provider: provider,
        p_provider_message_id: providerMessageId,
        p_error_code: errorCode,
        p_error_message: deliveryError,
        p_now: now.toISOString(),
      })
      if (completionError) throw new Error(`Notification settlement failed: ${completionError.message}`)

      summary.processed++
      if (finalStatus === 'sent') summary.sent++
      else if (finalStatus === 'retry') {
        summary.retrying++
        summary.failed++
      } else if (finalStatus === 'expired') {
        summary.expired++
        summary.failed++
      } else {
        summary.dead_letter++
        summary.failed++
      }
    }

    // NTF-017: update moved banners and end started or cancelled ones (best effort).
    try { await reconcileLiveActivities(supabase as any, deliverLiveActivityPush, now.getTime()) }
    catch (error) { console.warn('[reminders-dispatch] live activity end skipped', error instanceof Error ? error.message : error) }

    await schedulerHeartbeat('completed', new Date(), summary)
    return new Response(JSON.stringify({ success: true, code: 'DISPATCH_COMPLETED', data: summary }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Reminder dispatch failed'
    await schedulerHeartbeat('failed', new Date(), summary, message).catch(() => undefined)
    return new Response(JSON.stringify({ error: message, code: 'DISPATCH_FAILED', data: summary }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
