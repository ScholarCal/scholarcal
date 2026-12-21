import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { BILLING_TIERS, PLAN_CATALOG, type BillingTier } from './planCatalog'
import { WEEKLY_ENTITLEMENT_CATALOG, type WeeklyUsageFeature } from './weeklyEntitlements'

const MIGRATION_PATH = 'supabase/migrations/20261119120000_weekly_quotas_match_plan_catalog.sql'
// PRC-010 lowered meetings_transcription afterwards; the effective state is both applied in order.
const STOPGAP_PATH = 'supabase/migrations/20261120120000_weekly_transcription_caps_stopgap.sql'
const BASELINE_PATH = 'supabase/migrations/20261012083254_scholarcal_schema_baseline.sql'

const migration = readFileSync(join(process.cwd(), MIGRATION_PATH), 'utf8')
const statements = migration
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')

type Row = { tier: string; feature: string; quota: number | null }
const key = (tier: string, feature: string) => `${tier}/${feature}`

/** Rows of every `('tier', 'feature', value)` VALUES tuple in a SQL block. */
function valuesRows(sql: string): Row[] {
  return [...sql.matchAll(/\(\s*'(\w+)',\s*'(\w+)',\s*(NULL::integer|\d+)\s*\)/g)].map((match) => ({
    tier: match[1],
    feature: match[2],
    quota: match[3].startsWith('NULL') ? null : Number(match[3]),
  }))
}

const [updateSql, verifySql] = statements.split(/DO \$verify\$/)
const stopgapRows = valuesRows(
  readFileSync(join(process.cwd(), STOPGAP_PATH), 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/DO \$verify\$/)[0],
)
const updateRows = valuesRows(updateSql)
const verifyRows = valuesRows(verifySql ?? '')
/** Rows after this migration and the later PRC-010 stopgap, in apply order. */
const effectiveRows = updateRows.map((row) =>
  stopgapRows.find((later) => later.tier === row.tier && later.feature === row.feature) ?? row,
)

/** Seed rows from the baseline: ('tier','feature',enabled,...,weekly_quota). */
function baselinePolicy(): Map<string, { enabled: boolean; quota: number | null }> {
  const baseline = readFileSync(join(process.cwd(), BASELINE_PATH), 'utf8')
  const seed = baseline.slice(baseline.indexOf('INSERT INTO public.feature_policy'))
  const rows = new Map<string, { enabled: boolean; quota: number | null }>()
  for (const match of seed.matchAll(/\('(\w+)','(\w+)',(true|false),[^)]*,(NULL|\d+)\)/g)) {
    rows.set(key(match[1], match[2]), {
      enabled: match[3] === 'true',
      quota: match[4] === 'NULL' ? null : Number(match[4]),
    })
  }
  return rows
}

const PUBLIC_BILLING_TIERS = BILLING_TIERS.filter((tier) => tier !== 'dev') as BillingTier[]
const MIGRATED_FEATURES: WeeklyUsageFeature[] = ['meetings_recorded', 'meetings_transcription', 'notes_created']

describe('weekly quotas match the plan catalog (PRC-002)', () => {
  it('TC-PRC-QUOTA-02: every migrated row, after later migrations, equals PLAN_CATALOG for its tier (drift guard)', () => {
    const expected = PUBLIC_BILLING_TIERS.flatMap((tier) =>
      MIGRATED_FEATURES.map((feature) => ({ tier, feature, quota: WEEKLY_ENTITLEMENT_CATALOG[feature][tier] })),
    )
    const sort = (rows: Row[]) => [...rows].sort((a, b) => key(a.tier, a.feature).localeCompare(key(b.tier, b.feature)))
    expect(sort(effectiveRows)).toEqual(sort(expected))
    // The verification block checks exactly the same targets as its own UPDATE.
    expect(sort(verifyRows)).toEqual(sort(updateRows))
  })

  it('TC-PRC-QUOTA-04: numbers as shipped in this migration (transcription later lowered by PRC-010)', () => {
    const value = (tier: string, feature: string) =>
      updateRows.find((row) => row.tier === tier && row.feature === feature)?.quota
    expect([value('free', 'meetings_recorded'), value('pro', 'meetings_recorded'), value('max', 'meetings_recorded')]).toEqual([3, 8, 20])
    expect([value('team_pro', 'meetings_recorded'), value('team_max', 'meetings_recorded')]).toEqual([8, 20])
    expect([
      value('free', 'meetings_transcription'),
      value('pro', 'meetings_transcription'),
      value('max', 'meetings_transcription'),
      value('team_pro', 'meetings_transcription'),
      value('team_max', 'meetings_transcription'),
    ]).toEqual([120, 480, 1800, 480, 1800])
    for (const tier of PUBLIC_BILLING_TIERS) {
      expect(value(tier, 'notes_created')).toBeNull()
    }
    expect(PLAN_CATALOG.free.weekly.notes).toBeNull()
    expect(PLAN_CATALOG.pro.weekly.notes).toBeNull()
    expect(PLAN_CATALOG.max.weekly.notes).toBeNull()
  })

  it('TC-PRC-QUOTA-05: baseline seed + migration enforce the catalog for every weekly feature and tier', () => {
    const policy = baselinePolicy()
    expect(policy.size).toBe(32)
    for (const row of [...updateRows, ...stopgapRows]) {
      const current = policy.get(key(row.tier, row.feature))
      expect(current, `${row.tier}/${row.feature} must exist: a missing row blocks the feature`).toBeDefined()
      policy.set(key(row.tier, row.feature), { enabled: current!.enabled, quota: row.quota })
    }
    for (const feature of Object.keys(WEEKLY_ENTITLEMENT_CATALOG) as WeeklyUsageFeature[]) {
      for (const tier of PUBLIC_BILLING_TIERS) {
        const effective = policy.get(key(tier, feature))
        // A disabled row is limit 0 in reserve_weekly_feature_usage, not unlimited.
        expect(effective?.enabled, `${tier}/${feature} enabled`).toBe(true)
        expect(effective?.quota, `${tier}/${feature} weekly_quota`).toBe(WEEKLY_ENTITLEMENT_CATALOG[feature][tier])
      }
    }
  })

  it('TC-PRC-QUOTA-03: updates by (billing_tier, feature) only, idempotently, and leaves other columns and YouTube rows alone', () => {
    expect(statements.match(/UPDATE public\.feature_policy/g)).toHaveLength(1)
    expect(statements).not.toMatch(/\b(INSERT|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/i)
    expect(updateSql).toContain('SET weekly_quota = target.weekly_quota,')
    expect(updateSql).toContain('WHERE policy.billing_tier = target.billing_tier::billing_tier')
    expect(updateSql).toContain('AND policy.feature = target.feature::feature_key')
    expect(updateSql).toContain('AND policy.weekly_quota IS DISTINCT FROM target.weekly_quota;')
    expect(statements).not.toMatch(/youtube/i)
    expect(statements).not.toMatch(/\b(daily_quota|monthly_quota|max_media_minutes|enabled\s*=)/)
    expect(statements).not.toContain("'dev'")
    expect(statements).not.toContain("'ai_scheduling'")
  })

  it('TC-PRC-QUOTA-06: fails loudly when a target row is missing, disabled or wrong', () => {
    expect(verifySql).toContain('WHERE policy.id IS NULL')
    expect(verifySql).toContain('OR NOT policy.enabled')
    expect(verifySql).toContain('OR policy.weekly_quota IS DISTINCT FROM expected.weekly_quota;')
    expect(verifySql).toContain('RAISE EXCEPTION')
  })
})

describe('the SQL quota functions treat NULL as unlimited and missing/disabled as blocked', () => {
  const baseline = readFileSync(join(process.cwd(), BASELINE_PATH), 'utf8')
  const reserve = baseline.slice(
    baseline.indexOf('CREATE OR REPLACE FUNCTION public.reserve_weekly_feature_usage_for_user('),
  )
  const body = reserve.slice(0, reserve.indexOf('$function$;'))

  it('TC-PRC-QUOTA-07: reserve_weekly_feature_usage_for_user semantics the migration relies on', () => {
    expect(body).toContain('SELECT policy.enabled, policy.weekly_quota')
    expect(body).toMatch(/IF NOT v_has_policy OR NOT v_policy_enabled THEN\s+v_limit := 0;/)
    expect(body).toContain('IF v_limit IS NOT NULL AND v_used + p_units > v_limit THEN')
    // No other per-row cap is consulted for weekly features.
    expect(body).not.toMatch(/daily_quota|monthly_quota|max_media_minutes/)
  })
})
