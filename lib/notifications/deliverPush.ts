import { reminderPushText } from '../../supabase/functions/_shared/pushPresentation'

/**
 * lib/notifications/deliverPush.ts
 *
 * Pure delivery function for web push notifications.
 * Uses the web-push npm package when available, falls back to a logged noop.
 */

export type PushSubscription = {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

export type PushPayload = {
  title: string
  body: string
  data?: Record<string, unknown>
}

export type PushResult = {
  success: boolean
  provider_message_id: string | null
  error: string | null
}

export async function deliverWebPush(
  subscription: PushSubscription,
  payload: PushPayload,
): Promise<PushResult> {
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY
  const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:noreply@scholarcal.app'

  if (!vapidPublicKey || !vapidPrivateKey) {
    console.warn('[deliverPush] VAPID keys not configured, skipping web push delivery')
    return { success: false, provider_message_id: null, error: 'VAPID keys not configured' }
  }

  try {
    // Dynamic import to avoid hard dependency — web-push may not be installed
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    let webpush: any
    try {
      webpush = await (Function('return import("web-push")')())
    } catch {
      return { success: false, provider_message_id: null, error: 'web-push package not installed' }
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey)

    const result = await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
      },
      JSON.stringify({ ...payload, ...reminderPushText(payload) }),
      typeof payload.data?.notification_job_id === 'string'
        ? { topic: payload.data.notification_job_id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) }
        : undefined,
    )

    return {
      success: true,
      provider_message_id: result.headers?.location ?? null,
      error: null,
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Push delivery failed'
    console.error('[deliverPush] failed', { endpoint: subscription.endpoint, error: message })
    return { success: false, provider_message_id: null, error: message }
  }
}
