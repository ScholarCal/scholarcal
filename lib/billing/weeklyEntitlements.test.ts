import { describe, expect, it, vi } from 'vitest'
import {
  WEEKLY_ENTITLEMENT_CATALOG,
  refundWeeklyFeatureUsage,
  reserveWeeklyFeatureUsage,
  upstreamUsageAttemptKey,
  weeklyUsageLimitFromError,
  weeklyUsageLimitPayload,
} from './weeklyEntitlements'

const resetAt = '2026-07-20T00:00:00+00:00'
const weekStart = '2026-07-13T00:00:00+00:00'

describe('weekly entitlements', () => {
  it('keeps team plans aligned and dev unlimited', () => {
    for (const limits of Object.values(WEEKLY_ENTITLEMENT_CATALOG)) {
      expect(limits.team_pro).toBe(limits.pro)
      expect(limits.team_max).toBe(limits.max)
      expect(limits.dev).toBeNull()
    }
    expect(WEEKLY_ENTITLEMENT_CATALOG).toMatchObject({
      // Notes are unlimited on every tier — they cost us nothing and are not
      // what anyone pays for.
      notes_created: { free: null, pro: null, max: null },
      meetings_recorded: { free: 3, pro: 8, max: 20 },
      meetings_transcription: { free: 60, pro: 75, max: 170 },
      ai_scheduling: { free: 10, pro: 60, max: 250 },
    })
  })

  it('reserves through the atomic RPC with an idempotency key', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        allowed: true,
        reservationId: 'reservation-1',
        feature: 'ai_scheduling',
        tier: 'free',
        limit: 10,
        used: 1,
        requested: 1,
        remaining: 9,
        weekStart,
        resetAt,
        idempotent: false,
      },
      error: null,
    })

    const decision = await reserveWeeklyFeatureUsage({ rpc }, 'ai_scheduling', {
      idempotencyKey: 'assistant:request-1',
      metadata: { source: 'web' },
    })

    expect(decision.remaining).toBe(9)
    expect(rpc).toHaveBeenCalledWith('reserve_weekly_feature_usage', {
      p_feature: 'ai_scheduling',
      p_units: 1,
      p_idempotency_key: 'assistant:request-1',
      p_metadata: { source: 'web' },
    })
  })

  it('reserves for the authenticated API-key owner through the service-role RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        allowed: true,
        reservationId: 'reservation-1',
        feature: 'ai_scheduling',
        tier: 'free',
        limit: 10,
        used: 1,
        requested: 1,
        remaining: 9,
        weekStart,
        resetAt,
        idempotent: false,
      },
      error: null,
    })

    await reserveWeeklyFeatureUsage({ rpc }, 'ai_scheduling', {
      idempotencyKey: 'assistant:request-1',
      metadata: { client: 'api_key' },
      trustedUserId: 'user-1',
    })

    expect(rpc).toHaveBeenCalledWith('reserve_weekly_feature_usage_for_user', {
      p_user_id: 'user-1',
      p_feature: 'ai_scheduling',
      p_units: 1,
      p_idempotency_key: 'assistant:request-1',
      p_metadata: { client: 'api_key' },
    })
  })

  it('generates a distinct server-owned key for every uncached upstream attempt', () => {
    const first = upstreamUsageAttemptKey('ai-scheduling-call')
    const second = upstreamUsageAttemptKey('ai-scheduling-call')

    expect(first).toMatch(/^ai-scheduling-call:[0-9a-f-]{36}$/)
    expect(second).toMatch(/^ai-scheduling-call:[0-9a-f-]{36}$/)
    expect(second).not.toBe(first)
  })

  it('normalizes database-trigger rejections to the shared 429 payload', () => {
    const parsed = weeklyUsageLimitFromError({
      code: 'PQU01',
      message: JSON.stringify({
        allowed: false,
        reservationId: null,
        feature: 'notes_created',
        tier: 'free',
        limit: 10,
        used: 10,
        requested: 1,
        remaining: 0,
        weekStart,
        resetAt,
        idempotent: false,
      }),
    })

    expect(parsed).not.toBeNull()
    expect(weeklyUsageLimitPayload(parsed!)).toEqual({
      error: 'Weekly usage limit reached',
      code: 'USAGE_LIMIT_REACHED',
      feature: 'notes_created',
      tier: 'free',
      limit: 10,
      used: 10,
      requested: 1,
      remaining: 0,
      reset_at: resetAt,
      upgrade_url: '/pricing?checkout=pro_monthly',
      recommended_plan: 'pro',
    })
  })

  it('refunds a reservation once through the release RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { released: true, reservationId: 'reservation-1', feature: 'meetings_transcription', used: 0 },
      error: null,
    })

    await expect(refundWeeklyFeatureUsage({ rpc }, 'user-1', 'reservation-1', 'transcription_failed')).resolves.toMatchObject({
      released: true,
      used: 0,
    })
    expect(rpc).toHaveBeenCalledWith('refund_weekly_feature_usage_for_user', {
      p_user_id: 'user-1',
      p_reservation_id: 'reservation-1',
      p_reason: 'transcription_failed',
    })
  })
})
