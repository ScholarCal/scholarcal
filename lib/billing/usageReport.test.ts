import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockResolveFreshBillingTier = vi.fn()
vi.mock('@/lib/billing/serverEntitlements', () => ({
  resolveFreshBillingTier: (...args: unknown[]) => mockResolveFreshBillingTier(...args),
}))

import { buildUsageReport, weeklyWindow } from './usageReport'

type Filter = [string, string, unknown]

/** Minimal PostgREST-shaped fake: records filters, answers per table. */
class FakeDb {
  calls: Array<{ table: string; filters: Filter[] }> = []
  constructor(
    private readonly policies: Array<{ feature: string; enabled: boolean; weekly_quota: number | null }>,
    private readonly weekly: Array<{ feature: string; used_units: number }>,
    private readonly ledgerCount = 0,
  ) {}

  from(table: string) {
    const call = { table, filters: [] as Filter[] }
    this.calls.push(call)
    const self = this
    const builder: any = {
      select: () => builder,
      eq: (column: string, value: unknown) => { call.filters.push(['eq', column, value]); return builder },
      in: (column: string, value: unknown) => { call.filters.push(['in', column, value]); return builder },
      gte: (column: string, value: unknown) => { call.filters.push(['gte', column, value]); return builder },
      then: (resolve: (value: unknown) => void) => {
        if (table === 'feature_policy') return resolve({ data: self.policies, error: null })
        if (table === 'feature_weekly_usage') return resolve({ data: self.weekly, error: null })
        if (table === 'feature_usage_ledger') return resolve({ count: self.ledgerCount, error: null })
        return resolve({ data: null, error: { message: `unexpected table ${table}` } })
      },
    }
    return builder
  }
}

const FREE_POLICIES = [
  { feature: 'meetings_recorded', enabled: true, weekly_quota: 3 },
  { feature: 'meetings_transcription', enabled: true, weekly_quota: 120 },
  { feature: 'ai_scheduling', enabled: true, weekly_quota: 10 },
  { feature: 'notes_created', enabled: true, weekly_quota: 10 },
]
const NOW = new Date('2026-11-19T15:30:00Z') // a Thursday

beforeEach(() => {
  vi.clearAllMocks()
})

describe('weeklyWindow (PRC-006)', () => {
  it('TC-PRC-USE-01: the week starts Monday 00:00 UTC and resets seven days later', () => {
    expect(weeklyWindow(NOW)).toEqual({ start: '2026-11-16T00:00:00.000Z', resetAt: '2026-11-23T00:00:00.000Z' })
    expect(weeklyWindow(new Date('2026-11-16T00:00:00Z')).start).toBe('2026-11-16T00:00:00.000Z')
    expect(weeklyWindow(new Date('2026-11-22T23:59:59Z')).start).toBe('2026-11-16T00:00:00.000Z')
  })
})

describe('buildUsageReport (PRC-006)', () => {
  it('TC-PRC-USE-02: reports the enforced allowances, used and remaining for the key owner only', async () => {
    mockResolveFreshBillingTier.mockResolvedValue('free')
    const db = new FakeDb(FREE_POLICIES, [{ feature: 'meetings_recorded', used_units: 2 }, { feature: 'ai_scheduling', used_units: 10 }])
    const report = await buildUsageReport({ db, userId: 'user-1', now: NOW })

    expect(report.tier).toEqual({ key: 'free', name: 'Free', plan: 'free' })
    expect(report.week).toEqual({ start: '2026-11-16T00:00:00.000Z', reset_at: '2026-11-23T00:00:00.000Z', resets: 'Monday 00:00 UTC' })
    const byFeature = Object.fromEntries(report.allowances.map((row) => [row.feature, row]))
    expect(byFeature.recorded_meetings).toMatchObject({ limit: 3, used: 2, remaining: 1, period: 'week', reset_at: '2026-11-23T00:00:00.000Z' })
    expect(byFeature.ai_scheduling).toMatchObject({ limit: 10, used: 10, remaining: 0 })
    expect(byFeature.meeting_transcription_minutes).toMatchObject({ limit: 120, used: 0, remaining: 120 })
    expect(byFeature.youtube_summaries).toMatchObject({ period: 'trial', limit: 1 })
    expect(report.capabilities).toEqual({ knowledge_search: false, booking_branding: false })
    expect(report.upgrade).toEqual({
      recommended_plan: 'pro',
      recommended_plan_name: 'Plus',
      upgrade_url: 'https://scholarcal.com/pricing?checkout=pro_monthly&source=api',
    })

    // Every usage read is owner-filtered (service-role client, API-011).
    for (const call of db.calls.filter((c) => c.table !== 'feature_policy')) {
      expect(call.filters, call.table).toContainEqual(['eq', 'user_id', 'user-1'])
    }
    const weeklyCall = db.calls.find((c) => c.table === 'feature_weekly_usage')!
    expect(weeklyCall.filters).toContainEqual(['eq', 'week_start', '2026-11-16T00:00:00.000Z'])
    expect(db.calls.find((c) => c.table === 'feature_policy')!.filters).toContainEqual(['eq', 'billing_tier', 'free'])
  })

  it('TC-PRC-USE-03: shows Plus/Pro display names over internal keys, unlimited dev quotas and Pro capabilities', async () => {
    mockResolveFreshBillingTier.mockResolvedValue('max')
    const max = await buildUsageReport({ db: new FakeDb([{ feature: 'meetings_recorded', enabled: true, weekly_quota: 20 }], []), userId: 'u', now: NOW })
    expect(max.tier).toEqual({ key: 'max', name: 'Pro', plan: 'max' })
    expect(max.capabilities.knowledge_search).toBe(true)
    expect(max.upgrade).toBeNull()
    // A feature with no policy row is a zero allowance, matching the reserve RPC.
    expect(max.allowances.find((row) => row.feature === 'ai_scheduling')).toMatchObject({ limit: 0, remaining: 0 })

    mockResolveFreshBillingTier.mockResolvedValue('team_pro')
    const teamPlus = await buildUsageReport({ db: new FakeDb([], []), userId: 'u', now: NOW })
    expect(teamPlus.tier.name).toBe('Team Plus')
    expect(teamPlus.upgrade?.recommended_plan_name).toBe('Pro')

    mockResolveFreshBillingTier.mockResolvedValue('dev')
    const dev = await buildUsageReport({
      db: new FakeDb([{ feature: 'meetings_recorded', enabled: true, weekly_quota: null }], [{ feature: 'meetings_recorded', used_units: 40 }]),
      userId: 'u',
      now: NOW,
    })
    expect(dev.allowances.find((row) => row.feature === 'recorded_meetings')).toMatchObject({ unlimited: true, limit: null, remaining: null, used: 40 })
  })

  it('TC-PRC-USE-04: lists the plans with display names and catalog numbers for agents', async () => {
    mockResolveFreshBillingTier.mockResolvedValue('pro')
    const report = await buildUsageReport({ db: new FakeDb([], []), userId: 'u', now: NOW })
    expect(report.plans.map((plan) => [plan.key, plan.name, plan.monthly_price_usd, plan.annual_price_usd])).toEqual([
      ['free', 'Free', 0, 0],
      ['pro', 'Plus', 3.99, 39],
      ['max', 'Pro', 7.99, 79],
    ])
    expect(report.plans[0].weekly.meetings).toBe(3)
    expect(report.plans.map((plan) => plan.knowledge_search)).toEqual([false, false, true])
    expect(report.plans.map((plan) => plan.booking_branding)).toEqual([false, true, true])
    expect(report.capabilities).toEqual({ knowledge_search: false, booking_branding: true })
  })

  it('TC-PRC-USE-05: a billing lookup failure propagates (caller fails closed)', async () => {
    mockResolveFreshBillingTier.mockRejectedValue(new Error('BILLING_LOOKUP_FAILED:down'))
    await expect(buildUsageReport({ db: new FakeDb([], []), userId: 'u', now: NOW })).rejects.toThrow(/BILLING_LOOKUP_FAILED/)
  })
})
