import type { BillingTier } from '@/lib/billing/gates'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

// Meeting recording/transcription uses the shared weekly unit-based quota.
// This legacy ledger gate is only for YouTube summary jobs.
export type MediaFeature = 'youtube_single' | 'youtube_playlist'

export type MediaGateDecision =
  | 'allowed'
  | 'trial_allowed'
  | 'upgrade_required'
  | 'quota_exceeded'

export type MediaGateResult = {
  ok: boolean
  decision: MediaGateDecision
  reasonCode: string
  tier: BillingTier
  queueTier: 'dev' | 'max' | 'pro' | 'free'
  availableAfter: string | null
  estimatedReadyAt: string | null
}

function startOfDayIso(now = new Date()) {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

function startOfMonthIso(now = new Date()) {
  const d = new Date(now)
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

function tomorrowMorningIso(now = new Date()) {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d.toISOString()
}

export const DAILY_LIMITS: Record<BillingTier, Partial<Record<MediaFeature, number>>> = {
  free: { youtube_single: 0, youtube_playlist: 0 },
  // Daily is a burst cap, not the allowance — it stops a single day consuming
  // the whole month. The allowance people are sold is the monthly figure below.
  // Pro's burst is deliberately half its weekly allowance, so a single sitting
  // cannot empty the week. Max is looser because heavier use is what it is for.
  pro: { youtube_single: 2, youtube_playlist: 1 },
  max: { youtube_single: 5, youtube_playlist: 2 },
  team_pro: { youtube_single: 2, youtube_playlist: 1 },
  team_max: { youtube_single: 5, youtube_playlist: 2 },
  dev: { youtube_single: -1, youtube_playlist: -1 },
}

export const MONTHLY_LIMITS: Record<BillingTier, Partial<Record<MediaFeature, number>>> = {
  free: { youtube_single: 0, youtube_playlist: 0 },
  // Four weeks' worth of the advertised weekly allowance:
  //   pro  4 videos + 1 playlist  per week
  //   max 10 videos + 2 playlists per week
  // Sized against cost rather than generosity — see planCatalog for the model.
  // Max was 16 + 4, which put COGS near 70% of net revenue and left it earning
  // about the same absolute margin as Pro. At 10 + 2 it is ~39% and roughly
  // doubles Pro's margin. The old values (pro 80/20, max 400/100) were an order
  // of magnitude beyond either.
  pro: { youtube_single: 16, youtube_playlist: 4 },
  max: { youtube_single: 43, youtube_playlist: 9 },
  team_pro: { youtube_single: 16, youtube_playlist: 4 },
  team_max: { youtube_single: 43, youtube_playlist: 9 },
  dev: { youtube_single: -1, youtube_playlist: -1 },
}

async function countUsage(db: any, userId: string, feature: MediaFeature, sinceIso?: string): Promise<number> {
  let query = db
    .from('feature_usage_ledger')
    .select('id', { count: 'exact', head: true })
    .eq('actor_type', 'user')
    .eq('user_id', userId)
    .eq('feature', feature)
    .in('event_type', ['job_created', 'trial_consumed'])

  if (sinceIso) query = query.gte('created_at', sinceIso)

  const { count, error } = await query
  if (error) throw new Error(`USAGE_LOOKUP_FAILED:${error.message}`)
  return count ?? 0
}

export async function evaluateMediaGate(db: any, userId: string, feature: MediaFeature, surface: 'meetings' | 'public_api'): Promise<MediaGateResult> {
  const tier = await resolveFreshBillingTier(userId)

  if (tier === 'dev') {
    return {
      ok: true,
      decision: 'allowed',
      reasonCode: 'DEV_UNLIMITED',
      tier,
      queueTier: 'dev',
      availableAfter: null,
      estimatedReadyAt: null,
    }
  }

  if (tier === 'free') {
    // The public API includes a lifetime trial. Meetings follows the paid plan catalog.
    if (surface === 'public_api' && await countUsage(db, userId, feature) < 1) {
      return {
        ok: true,
        decision: 'trial_allowed',
        reasonCode: 'TRIAL_REMAINING',
        tier,
        queueTier: 'free',
        availableAfter: null,
        estimatedReadyAt: null,
      }
    }

    return {
      ok: false,
      decision: 'upgrade_required',
      reasonCode: 'PLAN_LOCKED',
      tier,
      queueTier: 'free',
      availableAfter: null,
      estimatedReadyAt: null,
    }
  }

  const dailyLimit = DAILY_LIMITS[tier][feature] ?? 0
  const monthlyLimit = MONTHLY_LIMITS[tier][feature] ?? 0

  if (dailyLimit !== -1) {
    const dailyUsed = await countUsage(db, userId, feature, startOfDayIso())
    if (dailyUsed >= dailyLimit) {
      return {
        ok: false,
        decision: 'quota_exceeded',
        reasonCode: 'DAILY_QUOTA_EXCEEDED',
        tier,
        queueTier: tier === 'max' || tier === 'team_max' ? 'max' : 'pro',
        availableAfter: null,
        estimatedReadyAt: null,
      }
    }
  }

  if (monthlyLimit !== -1) {
    const monthlyUsed = await countUsage(db, userId, feature, startOfMonthIso())
    if (monthlyUsed >= monthlyLimit) {
      return {
        ok: false,
        decision: 'quota_exceeded',
        reasonCode: 'MONTHLY_QUOTA_EXCEEDED',
        tier,
        queueTier: tier === 'max' || tier === 'team_max' ? 'max' : 'pro',
        availableAfter: null,
        estimatedReadyAt: null,
      }
    }
  }

  const isMax = tier === 'max' || tier === 'team_max'
  const isPro = tier === 'pro' || tier === 'team_pro'

  if (feature === 'youtube_playlist' && isPro) {
    const availableAfter = tomorrowMorningIso()
    return {
      ok: true,
      decision: 'allowed',
      reasonCode: 'PLAN_OK_DELAYED',
      tier,
      queueTier: 'pro',
      availableAfter,
      estimatedReadyAt: availableAfter,
    }
  }

  return {
    ok: true,
    decision: 'allowed',
    reasonCode: 'PLAN_OK',
    tier,
    queueTier: isMax ? 'max' : 'pro',
    availableAfter: null,
    estimatedReadyAt: null,
  }
}

function startOfNextMonthIso(now = new Date()) {
  const d = new Date(now)
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  d.setMonth(d.getMonth() + 1)
  return d.toISOString()
}

function startOfNextDayIso(now = new Date()) {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + 1)
  return d.toISOString()
}

export type MediaUsageSnapshot = {
  feature: MediaFeature
  /** 'trial' = Free's one lifetime try; 'month' = paid monthly allowance. */
  period: 'trial' | 'month' | 'unlimited'
  limit: number | null
  used: number
  remaining: number | null
  daily_limit: number | null
  daily_used: number | null
  reset_at: string | null
}

/**
 * Read-only view of the same counters evaluateMediaGate enforces, for the
 * usage endpoint and structured quota errors (PRC-006/PRC-007).
 */
export async function mediaUsageSnapshot(
  db: any,
  userId: string,
  tier: BillingTier,
  feature: MediaFeature,
  now = new Date(),
): Promise<MediaUsageSnapshot> {
  if (tier === 'dev') {
    return { feature, period: 'unlimited', limit: null, used: 0, remaining: null, daily_limit: null, daily_used: null, reset_at: null }
  }
  if (tier === 'free') {
    const used = await countUsage(db, userId, feature)
    return { feature, period: 'trial', limit: 1, used, remaining: Math.max(0, 1 - used), daily_limit: null, daily_used: null, reset_at: null }
  }
  const monthlyLimit = MONTHLY_LIMITS[tier][feature] ?? 0
  const dailyLimit = DAILY_LIMITS[tier][feature] ?? 0
  const [used, dailyUsed] = await Promise.all([
    countUsage(db, userId, feature, startOfMonthIso(now)),
    countUsage(db, userId, feature, startOfDayIso(now)),
  ])
  const monthlyRemaining = Math.max(0, monthlyLimit - used)
  const dailyRemaining = Math.max(0, dailyLimit - dailyUsed)
  return {
    feature,
    period: 'month',
    limit: monthlyLimit,
    used,
    remaining: Math.min(monthlyRemaining, dailyRemaining),
    daily_limit: dailyLimit,
    daily_used: dailyUsed,
    reset_at: monthlyRemaining > 0 && dailyRemaining === 0 ? startOfNextDayIso(now) : startOfNextMonthIso(now),
  }
}

/**
 * consume_user_feature_usage derives the user from auth.uid(), which is null
 * for the service-role client behind API-key routes, so the RPC always failed
 * there and agent YouTube summaries were never counted. API-key routes record
 * the same ledger rows directly with an explicit owner id instead.
 */
export async function consumeMediaUsageForUser(
  adminDb: any,
  userId: string,
  feature: MediaFeature,
  gate: MediaGateResult,
  refType?: string,
  refId?: string,
) {
  if (!userId) throw new Error('USAGE_INSERT_FAILED:owner id required')
  const eventTypes = gate.decision === 'trial_allowed'
    ? ['trial_consumed', 'job_created']
    : ['job_created']
  const rows = eventTypes.map((eventType) => ({
    actor_type: 'user',
    user_id: userId,
    feature,
    units: 1,
    event_type: eventType,
    ref_type: refType ?? null,
    ref_id: refId ?? null,
  }))
  const { error } = await adminDb.from('feature_usage_ledger').insert(rows)
  // 23505: a retried job already recorded these events (the RPC's ON CONFLICT DO NOTHING).
  if (error && error.code !== '23505') throw new Error(`USAGE_INSERT_FAILED:${error.message}`)
}

export async function consumeMediaUsage(
  db: any,
  _userId: string,
  feature: MediaFeature,
  gate: MediaGateResult,
  refType?: string,
  refId?: string,
) {
  // Usage writes go through a SECURITY DEFINER function that derives the user
  // from auth.uid(). The ledger intentionally exposes only SELECT through RLS,
  // so inserting with a user-scoped client would fail in production. The RPC
  // also records all events in one statement and de-duplicates retried jobs.
  const eventTypes = gate.decision === 'trial_allowed'
    ? ['trial_consumed', 'job_created']
    : ['job_created']
  const { error } = await db.rpc('consume_user_feature_usage', {
    p_feature: feature,
    p_event_types: eventTypes,
    p_ref_type: refType ?? null,
    p_ref_id: refId ?? null,
  })
  if (error) throw new Error(`USAGE_INSERT_FAILED:${error.message}`)
}
