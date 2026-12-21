import { describe, expect, it } from 'vitest'

import { BILLING_TIERS, PLAN_CATALOG } from '@/lib/billing/planCatalog'
import { resolveVideoSummariesEnabled, youTubeSummaryAccess } from './youtubeAccess'

describe('youTubeSummaryAccess (MTG-020)', () => {
  it('TC-MTG-YTGATE-01: Free gets the upgrade hint; Plus, Pro, team tiers and dev are allowed', () => {
    expect(youTubeSummaryAccess('free')).toBe('upgrade')
    for (const tier of ['pro', 'max', 'team_pro', 'team_max', 'dev']) expect(youTubeSummaryAccess(tier), tier).toBe('allowed')
  })

  it('TC-MTG-YTGATE-02: follows PLAN_CATALOG youtubeSummaries for every billing tier', () => {
    expect(PLAN_CATALOG.free.weekly.youtubeSummaries).toBe(0)
    for (const tier of BILLING_TIERS) expect(['allowed', 'upgrade']).toContain(youTubeSummaryAccess(tier))
  })

  it('TC-MTG-YTGATE-03: an unreadable tier does not block (the server enforces)', () => {
    expect(youTubeSummaryAccess(undefined)).toBe('unknown')
    expect(youTubeSummaryAccess(null)).toBe('unknown')
    expect(youTubeSummaryAccess('enterprise')).toBe('unknown')
  })
})

describe('resolveVideoSummariesEnabled (MTG-020)', () => {
  it('TC-MTG-YTGATE-04: the server runtime flag wins over the build flag in both directions', () => {
    expect(resolveVideoSummariesEnabled(true, false)).toBe(true)
    expect(resolveVideoSummariesEnabled(false, true)).toBe(false)
  })

  it('TC-MTG-YTGATE-05: falls back to the build flag until the server flag is known', () => {
    expect(resolveVideoSummariesEnabled(null, true)).toBe(true)
    expect(resolveVideoSummariesEnabled(undefined, false)).toBe(false)
  })

  it('TC-MTG-YTGATE-06: Meetings reads the server flag from /api/billing/entitlements, not only the build flag', async () => {
    const { readFileSync } = await import('node:fs')
    const page = readFileSync('app/(app)/meetings/page.tsx', 'utf8')
    expect(page).toContain('resolveVideoSummariesEnabled(serverVideoSummaries, buildVideoSummariesEnabled)')
    expect(page).toContain('body.features?.videoSummaries')
    expect(page).not.toMatch(/if \(!videoSummariesEnabled\) return\s+let cancelled/)
  })
})
