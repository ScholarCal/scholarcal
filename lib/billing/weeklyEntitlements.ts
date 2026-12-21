import {
  BILLING_TIERS,
  getWeeklyAllowance,
  type BillingTier,
  type WeeklyAllowanceKey,
} from '@/lib/billing/planCatalog'

export type WeeklyUsageFeature =
  | 'notes_created'
  | 'meetings_recorded'
  | 'meetings_transcription'
  | 'ai_scheduling'

export type WeeklyFeatureLimit = number | null

function allowanceByTier(allowance: WeeklyAllowanceKey): Record<BillingTier, WeeklyFeatureLimit> {
  return Object.fromEntries(
    BILLING_TIERS.map((tier) => [tier, getWeeklyAllowance(tier, allowance)]),
  ) as Record<BillingTier, WeeklyFeatureLimit>
}

/** null means unlimited. The public values come from the shared plan catalog. */
export const WEEKLY_ENTITLEMENT_CATALOG: Record<
  WeeklyUsageFeature,
  Record<BillingTier, WeeklyFeatureLimit>
> = {
  notes_created: allowanceByTier('notes'),
  meetings_recorded: allowanceByTier('meetings'),
  meetings_transcription: allowanceByTier('transcriptionMinutes'),
  ai_scheduling: allowanceByTier('aiSchedulingCalls'),
}

export const USAGE_LIMIT_REACHED = 'USAGE_LIMIT_REACHED' as const
export const WEEKLY_QUOTA_DATABASE_ERROR = 'PQU01' as const

export type WeeklyUsageDecision = {
  allowed: boolean
  reservationId: string | null
  feature: WeeklyUsageFeature
  tier: BillingTier
  limit: number | null
  used: number
  requested: number
  remaining: number | null
  weekStart: string
  resetAt: string
  idempotent: boolean
}

export type WeeklyUsageLimitPayload = {
  error: 'Weekly usage limit reached'
  code: typeof USAGE_LIMIT_REACHED
  feature: string
  tier: BillingTier
  limit: number
  used: number
  requested: number
  remaining: number
  reset_at: string
  upgrade_url: string
  recommended_plan: 'pro' | 'max' | null
}

const FEATURES = new Set<WeeklyUsageFeature>(Object.keys(WEEKLY_ENTITLEMENT_CATALOG) as WeeklyUsageFeature[])
const TIERS = new Set<BillingTier>(['free', 'pro', 'max', 'team_pro', 'team_max', 'dev'])

function finiteNonnegative(value: unknown): number | null {
  if (value === null) return null
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}

function normalizeDecision(value: unknown): WeeklyUsageDecision {
  if (!value || typeof value !== 'object') throw new Error('WEEKLY_USAGE_INVALID_RESPONSE')
  const row = value as Record<string, unknown>
  const feature = String(row.feature ?? '') as WeeklyUsageFeature
  const tier = String(row.tier ?? '') as BillingTier
  const reservationId = row.reservationId == null ? null : String(row.reservationId)
  const allowed = row.allowed === true
  const used = finiteNonnegative(row.used)
  const requested = finiteNonnegative(row.requested)
  const limit = finiteNonnegative(row.limit)
  const remaining = finiteNonnegative(row.remaining)
  const weekStart = String(row.weekStart ?? '')
  const resetAt = String(row.resetAt ?? '')

  if (
    !FEATURES.has(feature)
    || !TIERS.has(tier)
    || used === null
    || requested === null
    || requested < 1
    || !weekStart
    || !resetAt
    || (allowed && !reservationId)
    || (!allowed && limit === null)
  ) {
    throw new Error('WEEKLY_USAGE_INVALID_RESPONSE')
  }

  return {
    allowed,
    reservationId,
    feature,
    tier,
    limit,
    used,
    requested,
    remaining,
    weekStart,
    resetAt,
    idempotent: row.idempotent === true,
  }
}

function parseJsonMessage(message: string): unknown {
  try {
    return JSON.parse(message)
  } catch {
    const start = message.indexOf('{')
    const end = message.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(message.slice(start, end + 1))
    } catch {
      return null
    }
  }
}

function databaseErrorCode(error: unknown): string | null {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code ?? '')
    : null
}

function databaseErrorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message?: unknown }).message ?? '')
  }
  return error instanceof Error ? error.message : String(error ?? '')
}

export class WeeklyUsageLimitError extends Error {
  readonly code = USAGE_LIMIT_REACHED

  constructor(public readonly decision: WeeklyUsageDecision) {
    super('Weekly usage limit reached')
    this.name = 'WeeklyUsageLimitError'
  }
}

export function weeklyUsageLimitFromError(error: unknown): WeeklyUsageLimitError | null {
  if (error instanceof WeeklyUsageLimitError) return error
  if (
    databaseErrorCode(error) === USAGE_LIMIT_REACHED
    && error
    && typeof error === 'object'
    && 'decision' in error
  ) {
    try {
      const decision = normalizeDecision((error as { decision?: unknown }).decision)
      return decision.allowed ? null : new WeeklyUsageLimitError(decision)
    } catch {
      return null
    }
  }
  if (databaseErrorCode(error) !== WEEKLY_QUOTA_DATABASE_ERROR) return null

  try {
    const decision = normalizeDecision(parseJsonMessage(databaseErrorMessage(error)))
    return decision.allowed ? null : new WeeklyUsageLimitError(decision)
  } catch {
    return null
  }
}

export function weeklyUsageLimitPayload(
  value: WeeklyUsageDecision | WeeklyUsageLimitError,
): WeeklyUsageLimitPayload {
  const decision = value instanceof WeeklyUsageLimitError ? value.decision : value
  if (decision.allowed || decision.limit === null) {
    throw new Error('A denied finite quota decision is required')
  }
  const recommendedPlan = decision.tier === 'free'
    ? 'pro'
    : decision.tier === 'pro' || decision.tier === 'team_pro'
      ? 'max'
      : null
  return {
    error: 'Weekly usage limit reached',
    code: USAGE_LIMIT_REACHED,
    feature: publicWeeklyUsageFeature(decision.feature),
    tier: decision.tier,
    limit: decision.limit,
    used: decision.used,
    requested: decision.requested,
    remaining: decision.remaining ?? 0,
    reset_at: decision.resetAt,
    upgrade_url: recommendedPlan ? `/pricing?checkout=${recommendedPlan}_monthly` : '/pricing',
    recommended_plan: recommendedPlan,
  }
}

/** Public aliases match normalizeUsageFeature used by web, mobile, and extension clients. */
export function publicWeeklyUsageFeature(feature: WeeklyUsageFeature): string {
  switch (feature) {
    case 'meetings_recorded': return 'recorded_meetings'
    case 'meetings_transcription': return 'meeting_transcription_minutes'
    default: return feature
  }
}

export async function reserveWeeklyFeatureUsage(
  db: any,
  feature: WeeklyUsageFeature,
  {
    units = 1,
    idempotencyKey,
    metadata = {},
    trustedUserId,
  }: {
    units?: number
    idempotencyKey: string
    metadata?: Record<string, unknown>
    /** Set only after application-level API-key authentication. */
    trustedUserId?: string
  },
): Promise<WeeklyUsageDecision> {
  const args = {
    p_feature: feature,
    p_units: units,
    p_idempotency_key: idempotencyKey,
    p_metadata: metadata,
  }
  const { data, error } = trustedUserId
    ? await db.rpc('reserve_weekly_feature_usage_for_user', {
      p_user_id: trustedUserId,
      ...args,
    })
    : await db.rpc('reserve_weekly_feature_usage', args)
  if (error) throw new Error(`WEEKLY_USAGE_RESERVATION_FAILED:${error.message ?? 'unknown error'}`)
  return normalizeDecision(data)
}

export async function refundWeeklyFeatureUsage(
  db: any,
  userId: string,
  reservationId: string,
  reason: string,
): Promise<{ released: boolean; reservationId: string; feature: WeeklyUsageFeature; used: number }> {
  const { data, error } = await db.rpc('refund_weekly_feature_usage_for_user', {
    p_user_id: userId,
    p_reservation_id: reservationId,
    p_reason: reason,
  })
  if (error) throw new Error(`WEEKLY_USAGE_REFUND_FAILED:${error.message ?? 'unknown error'}`)
  const row = data as Record<string, unknown> | null
  if (!row || !FEATURES.has(String(row.feature ?? '') as WeeklyUsageFeature)) {
    throw new Error('WEEKLY_USAGE_INVALID_REFUND_RESPONSE')
  }
  return {
    released: row.released === true,
    reservationId: String(row.reservationId ?? reservationId),
    feature: String(row.feature) as WeeklyUsageFeature,
    used: finiteNonnegative(row.used) ?? 0,
  }
}

export function requestUsageIdempotencyKey(request: Request, prefix: string): string {
  const supplied = request.headers.get('idempotency-key')?.trim()
    || request.headers.get('x-idempotency-key')?.trim()
  const suffix = supplied && /^[a-zA-Z0-9._:-]{8,160}$/.test(supplied)
    ? supplied
    : crypto.randomUUID()
  return `${prefix}:${suffix}`.slice(0, 200)
}

/**
 * Use for paid upstream attempts that do not have a durable cached response.
 * A caller-controlled retry key is unsafe in that case: the quota RPC would
 * return the original reservation while the server repeated the paid call.
 */
export function upstreamUsageAttemptKey(prefix: string): string {
  return `${prefix}:${crypto.randomUUID()}`.slice(0, 200)
}

export async function getWeeklyFeatureUsageSummary(db: any): Promise<Array<{
  feature: WeeklyUsageFeature
  billingTier: BillingTier
  limit: number | null
  used: number
  remaining: number | null
  weekStart: string
  resetAt: string
}>> {
  const { data, error } = await db.rpc('get_weekly_feature_usage_summary')
  if (error) throw new Error(`WEEKLY_USAGE_SUMMARY_FAILED:${error.message ?? 'unknown error'}`)
  return (Array.isArray(data) ? data : []).map((row: Record<string, unknown>) => ({
    feature: String(row.feature) as WeeklyUsageFeature,
    billingTier: String(row.billing_tier) as BillingTier,
    limit: finiteNonnegative(row.limit_units),
    used: finiteNonnegative(row.used_units) ?? 0,
    remaining: finiteNonnegative(row.remaining_units),
    weekStart: String(row.week_start),
    resetAt: String(row.reset_at),
  }))
}
