import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  InProcessTestNotificationLimiter,
  consumeTestNotificationBudget,
  sendTestNotification,
} from './testNotification'
import type { deliverPushSubscription } from './dispatchPush'
import { applePushPayload } from '../../supabase/functions/_shared/pushPresentation'
import { describeTestNotificationResponse } from './testNotificationSummary'

describe('test notification rate limit (NTF-012)', () => {
  it('TC-NTF012-07: the fallback limiter allows 3 sends per rolling 10 minutes per user', () => {
    const limiter = new InProcessTestNotificationLimiter()
    const t0 = Date.parse('2026-11-19T12:00:00Z')
    expect(limiter.consume('u1', t0)).toBe(0)
    expect(limiter.consume('u1', t0 + 1_000)).toBe(0)
    expect(limiter.consume('u1', t0 + 2_000)).toBe(0)
    expect(limiter.consume('u1', t0 + 3_000)).toBe(597)
    expect(limiter.consume('u2', t0 + 3_000)).toBe(0)
    expect(limiter.consume('u1', t0 + 600_001)).toBe(0)
  })

  it('TC-NTF012-08: uses the deployment-wide RPC and falls back only when it is missing', async () => {
    const allowed = { rpc: vi.fn(async () => ({ data: 0, error: null })) }
    expect(await consumeTestNotificationBudget(allowed, 'u1')).toEqual({ retryAfterSeconds: 0, error: null })

    const limited = { rpc: vi.fn(async () => ({ data: 125, error: null })) }
    expect(await consumeTestNotificationBudget(limited, 'u1')).toEqual({ retryAfterSeconds: 125, error: null })

    const missing = { rpc: vi.fn(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.consume_notification_test_budget' } })) }
    const fallback = new InProcessTestNotificationLimiter(1)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await consumeTestNotificationBudget(missing, 'u1', fallback)).toEqual({ retryAfterSeconds: 0, error: null })
    expect((await consumeTestNotificationBudget(missing, 'u1', fallback)).retryAfterSeconds).toBeGreaterThan(0)

    const broken = { rpc: vi.fn(async () => ({ data: null, error: { code: '57014', message: 'timeout' } })) }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await consumeTestNotificationBudget(broken, 'u1')).toEqual({ retryAfterSeconds: 0, error: 'timeout' })
  })

  it('TC-NTF012-09: the migration fixes limit and window server-side and locks per user', () => {
    const sql = readFileSync(path.resolve(__dirname, '../../supabase/migrations/20261119130000_notification_test_send_budget.sql'), 'utf8')
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.consume_notification_test_budget\(\)\s+RETURNS integer/)
    expect(sql).toMatch(/SECURITY DEFINER/)
    expect(sql).toMatch(/auth\.uid\(\)/)
    expect(sql).toMatch(/pg_advisory_xact_lock/)
    expect(sql).toMatch(/IF v_count >= 3 THEN/)
    expect(sql).toMatch(/interval '10 minutes'/)
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/)
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.notification_test_sends FROM PUBLIC, anon, authenticated/)
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.consume_notification_test_budget\(\) TO authenticated/)
  })
})

describe('describeTestNotificationResponse (NTF-012)', () => {
  it('TC-NTF012-10: summarizes per-device outcomes in plain words', () => {
    expect(describeTestNotificationResponse({
      success: true,
      sent: 1,
      results: [
        { subscription_id: 'a', channel: 'web_push', provider: 'webpush', device_label: null, ok: true, reason: null, message: null, disabled: false },
        { subscription_id: 'b', channel: 'mobile_push', provider: 'apns', device_label: 'ios ScholarCal app', ok: false, reason: 'APNS_BAD_DEVICE_TOKEN', message: 'BadDeviceToken', disabled: true },
      ],
    })).toBe('Test sent to 1 of 2 devices. ios ScholarCal app: Apple no longer accepts this device token — reopen the app on that device to re-register (removed).')

    expect(describeTestNotificationResponse({ success: false, sent: 0, results: [], error: 'No device is registered for push notifications.' }))
      .toBe('No device is registered for push notifications.')
  })

  it('TC-NTF018-03: an accepted test says where to look when nothing appeared', () => {
    expect(describeTestNotificationResponse({
      success: true,
      sent: 1,
      results: [{ subscription_id: 'b', channel: 'mobile_push', provider: 'apns', device_label: 'ios ScholarCal app', ok: true, reason: null, message: null, disabled: false }],
    })).toBe('Test sent to 1 of 1 device. Nothing appeared? Check Notification Center, and that a Focus or Do Not Disturb is not silencing ScholarCal.')
  })
})

it('TC-NTF012-11: sends an expandable iOS countdown preview without creating a calendar event', async () => {
  const db = { from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [
      { id: 'ios', channel: 'mobile_push', provider: 'apns' },
      { id: 'web', channel: 'web_push', provider: 'webpush' },
    ] }) }
  const deliver = vi.fn<typeof deliverPushSubscription>().mockResolvedValue({
    success: true, error: null, error_code: null, disable_subscription: false,
  })
  const now = new Date('2026-11-19T12:00:00Z')
  expect((await sendTestNotification(db, 'student', { now, deliver })).results).toHaveLength(2)
  const ios = applePushPayload(deliver.mock.calls[0][1], now.getTime())
  expect(ios.aps.category).toBe('SCHOLARCAL_EVENT_REMINDER')
  expect(ios.data).toMatchObject({ kind: 'test_notification', title: 'Test event', start_time: '2026-11-19T12:05:00.000Z' })
  expect(ios.data).not.toHaveProperty('event_id')
  expect(deliver.mock.calls[1][1].data).not.toHaveProperty('start_time')
})
