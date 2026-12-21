import { describe, expect, it } from 'vitest'

import {
  normalizeUsageFeature,
  parseEntitlementsResponse,
  parseUsageLimitPayload,
  safeUpgradeUrl,
  usageFeatureLabel,
  type UsageLimitPayload,
} from './usageLimit'

describe('usage limit payloads', () => {
  const payload: UsageLimitPayload = {
    code: 'USAGE_LIMIT_REACHED',
    feature: 'notes_created',
    tier: 'free',
    limit: 10,
    used: 10,
    remaining: 0,
    reset_at: '2026-07-20T00:00:00.000Z',
    upgrade_url: '/pricing?checkout=pro_monthly',
    recommended_plan: 'pro',
  }

  it('parses the structured API response', () => {
    expect(parseUsageLimitPayload(payload)).toEqual(payload)
    expect(parseUsageLimitPayload({ details: payload })).toEqual(payload)
  })

  it('rejects unrelated and incomplete errors', () => {
    expect(parseUsageLimitPayload({ code: 'OTHER' })).toBeNull()
    expect(parseUsageLimitPayload({ ...payload, reset_at: undefined })).toBeNull()
    expect(parseUsageLimitPayload({ ...payload, used: -1 })).toBeNull()
  })

  it('accepts only ScholarCal pricing destinations', () => {
    expect(safeUpgradeUrl(payload)).toBe('/pricing?checkout=pro_monthly&source=limit&feature=notes_created')
    expect(safeUpgradeUrl({ ...payload, upgrade_url: 'https://scholarcal.com/pricing?checkout=pro_monthly' }))
      .toBe('https://scholarcal.com/pricing?checkout=pro_monthly&source=limit&feature=notes_created')
    expect(safeUpgradeUrl({ ...payload, upgrade_url: 'https://example.com/pay' }))
      .toBe('/pricing?checkout=pro_monthly&source=limit&feature=notes_created')
    expect(safeUpgradeUrl({ ...payload, upgrade_url: 'https://scholarcal.com/account/delete' }))
      .toBe('/pricing?checkout=pro_monthly&source=limit&feature=notes_created')
  })

  it('normalizes feature aliases for consistent labels', () => {
    expect(normalizeUsageFeature('meeting_transcription_minutes')).toBe('transcription_minutes')
    expect(usageFeatureLabel('ai_scheduling')).toBe('AI scheduling calls')
  })
})

describe('entitlements response', () => {
  it('drops malformed rows without failing the whole settings view', () => {
    expect(parseEntitlementsResponse({
      tier: 'pro',
      entitlements: [
        { feature: 'notes', limit: 50, used: 4, remaining: 46, reset_at: '2026-07-20T00:00:00Z' },
        { feature: 'broken' },
      ],
    }))?.toEqual({
      tier: 'pro',
      entitlements: [
        { feature: 'notes', limit: 50, used: 4, remaining: 46, reset_at: '2026-07-20T00:00:00Z' },
      ],
    })
  })

  it('preserves explicit unlimited developer allowances', () => {
    expect(parseEntitlementsResponse({
      tier: 'dev',
      entitlements: [
        { feature: 'ai_scheduling', limit: null, used: 123, remaining: null, reset_at: '2026-07-20T00:00:00Z' },
      ],
    }))?.toEqual({
      tier: 'dev',
      entitlements: [
        { feature: 'ai_scheduling', limit: null, used: 123, remaining: null, reset_at: '2026-07-20T00:00:00Z' },
      ],
    })
  })
})
