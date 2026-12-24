import { deliverMobilePush, type MobilePushResult } from './deliverMobilePush'
import { deliverWebPush, type PushPayload, type PushSubscription } from './deliverPush'

export type StoredPushSubscription = {
  installation_id?: string | null
  updated_at?: string
  channel: 'web_push' | 'mobile_push'
  provider: string | null
  endpoint: string
  p256dh: string | null
  auth: string | null
}

/**
 * Disable a subscription whose token the provider retired (NTF-011). The row
 * is kept, not deleted: the app's next launch re-registers and the
 * subscriptions upsert re-enables it if the same token comes back. Failures
 * are logged, never thrown — the delivery outcome is still recorded.
 */
export async function retirePushSubscription(
  db: any,
  userId: string,
  subscription: Pick<StoredPushSubscription, 'endpoint' | 'provider'>,
  code: string | null | undefined,
): Promise<boolean> {
  try {
    let query = db
      .from('notification_subscriptions')
      .update({ enabled: false })
      .eq('user_id', userId)
      .eq('endpoint', subscription.endpoint)
    if (subscription.provider) query = query.eq('provider', subscription.provider)
    const { error } = await query
    if (error) {
      console.error('[notifications.push] failed to retire subscription', { userId, provider: subscription.provider, code, error: error.message })
      return false
    }
    console.info('[notifications.push] retired dead push token', { userId, provider: subscription.provider, code })
    return true
  } catch (error) {
    console.error('[notifications.push] failed to retire subscription', { userId, provider: subscription.provider, code, error: error instanceof Error ? error.message : String(error) })
    return false
  }
}

export async function deliverPushSubscription(
  subscription: StoredPushSubscription,
  payload: PushPayload,
): Promise<MobilePushResult> {
  if (subscription.channel === 'mobile_push') {
    if (subscription.provider !== 'apns' && subscription.provider !== 'fcm') {
      return {
        success: false,
        provider_message_id: null,
        error: `Unsupported mobile push provider: ${subscription.provider ?? 'missing'}`,
        disable_subscription: true,
      }
    }
    return deliverMobilePush(subscription.provider, subscription.endpoint, payload)
  }

  if (!subscription.p256dh || !subscription.auth) {
    return {
      success: false,
      provider_message_id: null,
      error: 'Web push subscription keys are missing',
      disable_subscription: true,
    }
  }

  const result = await deliverWebPush({
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.p256dh, auth: subscription.auth },
  } as PushSubscription, payload)
  return { ...result, disable_subscription: false }
}
