import { onePerInstallation } from '../../supabase/functions/_shared/iosSurface'
import { randomUUID } from 'node:crypto'
import {
  deliverPushSubscription,
  retirePushSubscription,
  type StoredPushSubscription,
} from '@/lib/notifications/dispatchPush'
import type { TestNotificationDeviceResult } from '@/lib/notifications/testNotificationSummary'
import { resolveTestVariants, type TestNotificationVariant } from '@/lib/notifications/testVariants'

/**
 * NTF-012: the signed-in "Send test notification" action.
 *
 * Sends one push to each of the caller's own enabled devices through the same
 * delivery code reminders use, and reports a per-device result so the user (or
 * support) can see which device works and why another does not. Tokens and
 * endpoints never appear in the result.
 */

export const TEST_NOTIFICATION_LIMIT = 3
export const TEST_NOTIFICATION_WINDOW_MS = 10 * 60_000

export type TestSubscriptionRow = StoredPushSubscription & {
  id: string
  device_label: string | null
}

/**
 * reason: stable provider code (e.g. APNS_BAD_DEVICE_TOKEN) or PUSH_PROVIDER_ERROR.
 * message: provider text with token/endpoint removed. disabled: token retired.
 */
export type TestNotificationResult = TestNotificationDeviceResult

type Deliver = typeof deliverPushSubscription

function redact(message: string | null, subscription: StoredPushSubscription): string | null {
  if (!message) return null
  let safe = message
  for (const secret of [subscription.endpoint, subscription.p256dh, subscription.auth]) {
    if (secret && secret.length >= 8) safe = safe.split(secret).join('[redacted]')
  }
  return safe.slice(0, 300)
}

export async function sendTestNotification(
  db: any,
  userId: string,
  options: { deliver?: Deliver; now?: Date; variants?: readonly TestNotificationVariant[] } = {},
): Promise<{ results: TestNotificationResult[]; error: string | null }> {
  const deliver = options.deliver ?? deliverPushSubscription
  const now = options.now ?? new Date()

  const { data, error } = await db
    .from('notification_subscriptions')
    .select('id,channel,provider,endpoint,p256dh,auth,device_label,installation_id,updated_at')
    .eq('user_id', userId)
    .eq('enabled', true)
    .in('channel', ['mobile_push', 'web_push'])
    .limit(20)
  if (error) return { results: [], error: error.message }

  const rows = (data ?? []) as TestSubscriptionRow[]
  const testId = `test-${randomUUID()}`
  const results: TestNotificationResult[] = []
  // NTF-019: one push per requested type (the basic test by default).
  const variants = options.variants ?? resolveTestVariants(undefined) ?? []
  for (const row of onePerInstallation(rows)) {
    let result: Awaited<ReturnType<Deliver>> | null = null
    for (const variant of variants) {
      const payload = variant.build(now)
      const data = { ...payload.data }
      // The basic test shows the expandable countdown on iOS only (NTF-012).
      if (variant.id === 'basic' && !(row.channel === 'mobile_push' && row.provider === 'apns')) {
        delete data.title
        delete data.start_time
      }
      result = await deliver(row, {
        title: payload.title,
        body: payload.body,
        data: {
          ...data,
          // Type first: web push keeps only 32 characters of this as its topic,
          // and a shared prefix would make the samples replace each other.
          notification_job_id: `${variant.id}-${testId}`,
          // A test that arrives hours later is misleading; let it expire.
          expires_at: new Date(now.getTime() + TEST_NOTIFICATION_WINDOW_MS).toISOString(),
        },
      })
      // A device that rejected one type will reject the rest.
      if (!result.success) break
    }
    if (!result) continue
    let disabled = false
    if (result.disable_subscription) {
      disabled = await retirePushSubscription(db, userId, row, result.error_code)
    }
    results.push({
      subscription_id: row.id,
      channel: row.channel,
      provider: row.provider,
      device_label: row.device_label,
      ok: result.success,
      reason: result.success ? null : (result.error_code ?? 'PUSH_PROVIDER_ERROR'),
      message: result.success ? null : redact(result.error, row),
      disabled,
    })
  }
  return { results, error: null }
}

/**
 * Fallback limiter used only while the consume_notification_test_budget()
 * migration is not applied. Per-instance, so weaker than the RPC.
 */
export class InProcessTestNotificationLimiter {
  private readonly sends = new Map<string, number[]>()

  constructor(
    private readonly limit = TEST_NOTIFICATION_LIMIT,
    private readonly windowMs = TEST_NOTIFICATION_WINDOW_MS,
  ) {}

  /** Returns 0 when consumed, otherwise seconds until a send frees up. */
  consume(userId: string, now = Date.now()): number {
    const recent = (this.sends.get(userId) ?? []).filter((at) => at > now - this.windowMs)
    if (recent.length >= this.limit) {
      this.sends.set(userId, recent)
      return Math.max(1, Math.ceil((recent[0] + this.windowMs - now) / 1000))
    }
    recent.push(now)
    this.sends.set(userId, recent)
    return 0
  }
}

function isMissingFunction(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === 'PGRST202' || error.code === '42883'
    || /could not find the function/i.test(error.message ?? '')
}

const fallbackLimiter = new InProcessTestNotificationLimiter()

/**
 * Consume one test send for the caller. `retryAfterSeconds` is 0 when allowed.
 * `error` is set when the budget could not be checked at all (fail closed).
 */
export async function consumeTestNotificationBudget(
  db: any,
  userId: string,
  fallback: InProcessTestNotificationLimiter = fallbackLimiter,
): Promise<{ retryAfterSeconds: number; error: string | null }> {
  const { data, error } = await db.rpc('consume_notification_test_budget')
  if (error) {
    if (isMissingFunction(error)) {
      console.warn('[notifications.test] consume_notification_test_budget is missing; using the in-process limiter')
      return { retryAfterSeconds: fallback.consume(userId), error: null }
    }
    console.error('[notifications.test] rate-limit check failed', { userId, code: error.code, message: error.message })
    return { retryAfterSeconds: 0, error: error.message ?? 'rate limit unavailable' }
  }
  const retryAfter = typeof data === 'number' ? data : Number(data)
  return { retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 0, error: null }
}
