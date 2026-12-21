import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  TEST_NOTIFICATION_LIMIT,
  consumeTestNotificationBudget,
  sendTestNotification,
} from '@/lib/notifications/testNotification'
import { resolveTestVariants } from '@/lib/notifications/testVariants'

export const dynamic = 'force-dynamic'

/**
 * NTF-012: send a test push to the caller's own enabled devices.
 * Session (cookie or Supabase bearer) only — API keys are rejected.
 * Rate limited to 3 per 10 minutes per user.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  // NTF-019: an optional { variant } picks the notification type ('all' sends
  // each one). Checked before the budget so a bad request costs nothing.
  let requested: unknown
  try { requested = ((await request.json()) as { variant?: unknown } | null)?.variant } catch { requested = undefined }
  const variants = resolveTestVariants(requested)
  if (!variants) {
    return NextResponse.json({ error: 'Unknown notification type.', code: 'TEST_NOTIFICATION_VARIANT_UNKNOWN' }, { status: 400 })
  }

  const budget = await consumeTestNotificationBudget(supabase, user.id)
  if (budget.error) {
    return NextResponse.json({
      error: 'Test notifications are temporarily unavailable.',
      code: 'TEST_NOTIFICATION_RATE_LIMIT_UNAVAILABLE',
    }, { status: 503 })
  }
  if (budget.retryAfterSeconds > 0) {
    return NextResponse.json({
      error: `You can send ${TEST_NOTIFICATION_LIMIT} test notifications every 10 minutes. Try again in ${Math.ceil(budget.retryAfterSeconds / 60)} min.`,
      code: 'TEST_NOTIFICATION_RATE_LIMITED',
      retry_after_seconds: budget.retryAfterSeconds,
    }, { status: 429, headers: { 'Retry-After': String(budget.retryAfterSeconds) } })
  }

  const { results, error } = await sendTestNotification(supabase, user.id, { variants })
  if (error) {
    return NextResponse.json({ error: 'Could not load your devices.', code: 'SUBSCRIPTIONS_FETCH_FAILED' }, { status: 500 })
  }
  if (!results.length) {
    return NextResponse.json({
      success: false,
      code: 'PUSH_PERMISSION_REQUIRED',
      error: 'No device is registered for push notifications. Enable notifications on this device first.',
      sent: 0,
      results: [],
    })
  }

  const sent = results.filter((result) => result.ok).length
  return NextResponse.json({ success: sent > 0, sent, results, notifications: variants.length })
}
