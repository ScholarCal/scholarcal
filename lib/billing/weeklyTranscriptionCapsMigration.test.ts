import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { BILLING_TIERS, PLAN_CATALOG, type BillingTier } from './planCatalog'
import { WEEKLY_ENTITLEMENT_CATALOG } from './weeklyEntitlements'

// PRC-010: stopgap weekly transcription caps (Free 60 / Plus 75 / Pro 170).
const PATH = 'supabase/migrations/20261120120000_weekly_transcription_caps_stopgap.sql'
const sql = readFileSync(join(process.cwd(), PATH), 'utf8')
const statements = sql
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')
const [updateSql, verifySql = ''] = statements.split(/DO \$verify\$/)

function rows(block: string) {
  return [...block.matchAll(/\(\s*'(\w+)',\s*'(\w+)',\s*(\d+)\s*\)/g)]
    .map((match) => ({ tier: match[1], feature: match[2], quota: Number(match[3]) }))
    .sort((a, b) => a.tier.localeCompare(b.tier))
}

const PUBLIC_TIERS = BILLING_TIERS.filter((tier) => tier !== 'dev') as BillingTier[]

describe('stopgap transcription caps migration (PRC-010)', () => {
  it('TC-PRC-TXCAP-01: sets exactly the catalog minutes for every public tier', () => {
    const expected = PUBLIC_TIERS
      .map((tier) => ({ tier, feature: 'meetings_transcription', quota: WEEKLY_ENTITLEMENT_CATALOG.meetings_transcription[tier] }))
      .sort((a, b) => a.tier.localeCompare(b.tier))
    expect(rows(updateSql)).toEqual(expected)
    expect(rows(verifySql)).toEqual(expected)
  })

  it('TC-PRC-TXCAP-02: owner numbers — Free 60, Plus 75, Pro 170; meetings and AI scheduling unchanged', () => {
    expect([PLAN_CATALOG.free, PLAN_CATALOG.pro, PLAN_CATALOG.max].map((plan) => plan.weekly.transcriptionMinutes)).toEqual([60, 75, 170])
    expect([PLAN_CATALOG.free, PLAN_CATALOG.pro, PLAN_CATALOG.max].map((plan) => plan.weekly.meetings)).toEqual([3, 8, 20])
    expect([PLAN_CATALOG.free, PLAN_CATALOG.pro, PLAN_CATALOG.max].map((plan) => plan.weekly.aiSchedulingCalls)).toEqual([10, 60, 250])
    expect(WEEKLY_ENTITLEMENT_CATALOG.meetings_transcription.team_pro).toBe(75)
    expect(WEEKLY_ENTITLEMENT_CATALOG.meetings_transcription.team_max).toBe(170)
  })

  it('TC-PRC-TXCAP-03: only updates meetings_transcription weekly_quota, idempotently, with a failing verify block', () => {
    expect(statements.match(/UPDATE public\.feature_policy/g)).toHaveLength(1)
    expect(statements).not.toMatch(/\b(INSERT|DELETE|ALTER|DROP|CREATE|TRUNCATE)\b/i)
    expect(updateSql).toContain('SET weekly_quota = target.weekly_quota,')
    expect(updateSql).toContain('AND policy.weekly_quota IS DISTINCT FROM target.weekly_quota;')
    expect(statements).not.toMatch(/'(meetings_recorded|ai_scheduling|notes_created|dev)'/)
    expect(statements).not.toMatch(/youtube|daily_quota|monthly_quota|max_media_minutes/i)
    expect(verifySql).toContain('OR NOT policy.enabled')
    expect(verifySql).toContain('RAISE EXCEPTION')
  })

  it('TC-PRC-TXCAP-04: no grandfathering — the owner chose an immediate switch for existing subscribers', () => {
    expect(statements).not.toMatch(/current_period_start|created_at|grandfather/i)
  })
})
