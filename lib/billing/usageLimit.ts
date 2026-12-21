import { PLAN_CATALOG } from './planCatalog'

export type RecommendedPlan = 'pro' | 'max' | null

/** Display name for a recommended internal plan key: 'pro' → Plus, 'max' → Pro (PRC-001). */
export function recommendedPlanName(plan: RecommendedPlan): string | null {
  return plan ? PLAN_CATALOG[plan].name : null
}

export type UsageLimitPayload = {
  code: 'USAGE_LIMIT_REACHED'
  feature: string
  tier: string
  limit: number
  used: number
  remaining: number
  reset_at: string
  upgrade_url: string
  recommended_plan: RecommendedPlan
}

export type UsageEntitlement = {
  feature: string
  limit: number | null
  used: number
  remaining: number | null
  reset_at: string
}

export type EntitlementsResponse = {
  tier: string
  entitlements: UsageEntitlement[]
}

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null
}

function limitRecord(value: unknown): UnknownRecord | null {
  const record = asRecord(value)
  if (!record) return null
  if (record.code === 'USAGE_LIMIT_REACHED') return record

  for (const key of ['details', 'limit', 'payload']) {
    const nested = asRecord(record[key])
    if (nested?.code === 'USAGE_LIMIT_REACHED') return nested
  }
  return null
}

export function parseUsageLimitPayload(value: unknown): UsageLimitPayload | null {
  const record = limitRecord(value)
  if (!record) return null

  const feature = typeof record.feature === 'string' ? record.feature.trim() : ''
  const tier = typeof record.tier === 'string' ? record.tier.trim().toLowerCase() : ''
  const limit = finiteNonNegative(record.limit)
  const used = finiteNonNegative(record.used)
  const remaining = finiteNonNegative(record.remaining)
  const resetAt = typeof record.reset_at === 'string' ? record.reset_at.trim() : ''
  const recommendedPlan = record.recommended_plan === 'pro' || record.recommended_plan === 'max'
    ? record.recommended_plan
    : tier === 'pro' || tier === 'team_pro'
      ? 'max'
      : tier === 'free'
        ? 'pro'
        : null

  if (!feature || !tier || limit === null || used === null || remaining === null || !resetAt) {
    return null
  }

  return {
    code: 'USAGE_LIMIT_REACHED',
    feature,
    tier,
    limit,
    used,
    remaining,
    reset_at: resetAt,
    upgrade_url: typeof record.upgrade_url === 'string' ? record.upgrade_url : '',
    recommended_plan: recommendedPlan,
  }
}

export function parseEntitlementsResponse(value: unknown): EntitlementsResponse | null {
  const record = asRecord(value)
  if (!record || typeof record.tier !== 'string' || !Array.isArray(record.entitlements)) return null

  const entitlements = record.entitlements.flatMap((value): UsageEntitlement[] => {
    const entitlement = asRecord(value)
    if (!entitlement || typeof entitlement.feature !== 'string' || typeof entitlement.reset_at !== 'string') return []
    const unlimited = entitlement.limit === null && entitlement.remaining === null
    const limit = unlimited ? null : finiteNonNegative(entitlement.limit)
    const used = finiteNonNegative(entitlement.used)
    const remaining = unlimited ? null : finiteNonNegative(entitlement.remaining)
    if (used === null || (!unlimited && (limit === null || remaining === null))) return []
    return [{
      feature: entitlement.feature,
      limit,
      used,
      remaining,
      reset_at: entitlement.reset_at,
    }]
  })

  return { tier: record.tier, entitlements }
}

export function normalizeUsageFeature(feature: string): string {
  const normalized = feature.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (['notes', 'note', 'notes_created', 'note_creation', 'new_notes'].includes(normalized)) return 'notes'
  if (['meetings', 'meeting', 'meeting_recordings', 'meetings_recorded', 'recorded_meetings'].includes(normalized)) return 'meetings'
  if (['meeting_minutes', 'meetings_transcription', 'meeting_transcription_minutes', 'transcription_minutes', 'transcription'].includes(normalized)) return 'transcription_minutes'
  if (['ai', 'ai_calls', 'ai_scheduling', 'ai_scheduling_calls', 'scheduling_calls'].includes(normalized)) return 'ai_scheduling'
  return normalized
}

export function usageFeatureLabel(feature: string): string {
  switch (normalizeUsageFeature(feature)) {
    case 'notes': return 'new notes'
    case 'meetings': return 'recorded meetings'
    case 'transcription_minutes': return 'transcription minutes'
    case 'ai_scheduling': return 'AI scheduling calls'
    default: return feature.trim().replace(/[_-]+/g, ' ') || 'feature usage'
  }
}

export function usageAttributionFeature(feature: string): string | null {
  switch (normalizeUsageFeature(feature)) {
    case 'notes': return 'notes_created'
    case 'meetings': return 'meetings_recorded'
    case 'transcription_minutes': return 'meeting_transcription_minutes'
    case 'ai_scheduling': return 'ai_scheduling'
    default: return null
  }
}

function addLimitAttribution(url: URL, feature: string): URL {
  if (!url.searchParams.has('source')) url.searchParams.set('source', 'limit')
  const attributionFeature = usageAttributionFeature(feature)
  if (attributionFeature && !url.searchParams.has('feature')) {
    url.searchParams.set('feature', attributionFeature)
  }
  return url
}

export function safeUpgradeUrl(limit: Pick<UsageLimitPayload, 'feature' | 'upgrade_url' | 'recommended_plan'>): string {
  const fallbackUrl = new URL('/pricing', 'https://scholarcal.com')
  if (limit.recommended_plan) fallbackUrl.searchParams.set('checkout', `${limit.recommended_plan}_monthly`)
  const fallback = `${addLimitAttribution(fallbackUrl, limit.feature).pathname}${fallbackUrl.search}`
  const candidate = limit.upgrade_url.trim()
  if (!candidate) return fallback

  if (candidate.startsWith('/') && !candidate.startsWith('//')) {
    const parsed = addLimitAttribution(new URL(candidate, 'https://scholarcal.com'), limit.feature)
    if (parsed.pathname !== '/pricing' && !parsed.pathname.startsWith('/pricing/')) return fallback
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  }

  try {
    const parsed = new URL(candidate)
    if (
      parsed.protocol === 'https:'
      && ['scholarcal.com', 'www.scholarcal.com'].includes(parsed.hostname)
      && (parsed.pathname === '/pricing' || parsed.pathname.startsWith('/pricing/'))
    ) {
      return addLimitAttribution(parsed, limit.feature).toString()
    }
  } catch {
    // Use the known-safe local pricing URL.
  }
  return fallback
}

export function formatUsageReset(resetAt: string): string {
  const date = new Date(resetAt)
  if (Number.isNaN(date.getTime())) return 'at the next weekly reset'
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
