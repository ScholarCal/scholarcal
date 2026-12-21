/**
 * Aggregation for the credits shadow report (CRD-004). Pure: the admin-only
 * script `scripts/creditsShadowReport.ts` loads rows and prints the result.
 */

import { PLAN_CATALOG, publicPlanTierForBillingTier, type BillingTier } from '@/lib/billing/planCatalog'
import { PROPOSED_MONTHLY_GRANTS_V1 } from './tariffs'

export type ShadowOperationRow = {
  account_id: string
  operation_kind: string
  origin: string
  actual_credits: number | null
  provider_cost_usd: number | string | null
  created_at: string
}

export type OperationSummary = {
  operationKind: string
  origin: string
  count: number
  credits: number
  providerCostUsd: number
  pricedCount: number
}

export type UserMonthSummary = {
  accountId: string
  month: string
  tier: BillingTier
  credits: number
  grant: number | null
  percentOfGrant: number | null
  exhausted: boolean
  providerCostUsd: number
}

export type TierMarginSummary = {
  tier: BillingTier
  userMonths: number
  avgCredits: number
  avgProviderCostUsd: number
  maxProviderCostUsd: number
  monthlyPriceUsd: number | null
  avgMarginUsd: number | null
  exhaustedUserMonths: number
}

export type ShadowReport = {
  operations: OperationSummary[]
  userMonths: UserMonthSummary[]
  tiers: TierMarginSummary[]
}

function cost(value: number | string | null): number | null {
  if (value === null || value === undefined) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export type PlanGrantRow = {
  billing_tier: string
  version: number
  monthly_credits: number
  effective_from: string
  effective_to: string | null
}

/** Resolves a tier's grant for a `YYYY-MM` month. */
export type GrantResolver = (tier: BillingTier, month: string) => number | null

export const proposedGrantResolver: GrantResolver = (tier) =>
  (PROPOSED_MONTHLY_GRANTS_V1 as Partial<Record<BillingTier, number>>)[tier] ?? null

/**
 * The grant in force at the start of each month: rows effective by then and
 * not yet ended, highest version first. Scheduled future versions and expired
 * ones are ignored for that month.
 */
export function grantResolverFromRows(rows: readonly PlanGrantRow[]): GrantResolver {
  return (tier, month) => {
    const at = Date.parse(`${month}-01T00:00:00Z`)
    let best: PlanGrantRow | null = null
    for (const row of rows) {
      if (row.billing_tier !== tier) continue
      if (Date.parse(row.effective_from) > at) continue
      if (row.effective_to && Date.parse(row.effective_to) <= at) continue
      if (!best || row.version > best.version) best = row
    }
    return best ? best.monthly_credits : null
  }
}

export function buildShadowReport(
  rows: readonly ShadowOperationRow[],
  tierOf: (accountId: string) => BillingTier,
  grantFor: GrantResolver = proposedGrantResolver,
): ShadowReport {
  const ops = new Map<string, OperationSummary>()
  const months = new Map<string, UserMonthSummary>()

  for (const row of rows) {
    const opKey = `${row.operation_kind}|${row.origin}`
    const op = ops.get(opKey) ?? {
      operationKind: row.operation_kind,
      origin: row.origin,
      count: 0,
      credits: 0,
      providerCostUsd: 0,
      pricedCount: 0,
    }
    const credits = row.actual_credits ?? 0
    const usd = cost(row.provider_cost_usd)
    op.count += 1
    op.credits += credits
    if (usd !== null) {
      op.providerCostUsd += usd
      op.pricedCount += 1
    }
    ops.set(opKey, op)

    const month = row.created_at.slice(0, 7)
    const monthKey = `${row.account_id}|${month}`
    const tier = tierOf(row.account_id)
    const summary = months.get(monthKey) ?? {
      accountId: row.account_id,
      month,
      tier,
      credits: 0,
      grant: grantFor(tier, month),
      percentOfGrant: null,
      exhausted: false,
      providerCostUsd: 0,
    }
    summary.credits += credits
    summary.providerCostUsd += usd ?? 0
    months.set(monthKey, summary)
  }

  const userMonths = [...months.values()].map((summary) => {
    const percent = summary.grant ? Math.round((summary.credits / summary.grant) * 1000) / 10 : null
    // Spending the whole grant counts: nothing is left for the rest of the month.
    return { ...summary, percentOfGrant: percent, exhausted: summary.grant !== null && summary.credits >= summary.grant }
  }).sort((a, b) => a.month.localeCompare(b.month) || b.credits - a.credits)

  const byTier = new Map<BillingTier, UserMonthSummary[]>()
  for (const summary of userMonths) byTier.set(summary.tier, [...(byTier.get(summary.tier) ?? []), summary])
  const tiers = [...byTier.entries()].map(([tier, list]): TierMarginSummary => {
    const plan = publicPlanTierForBillingTier(tier)
    const price = plan ? PLAN_CATALOG[plan].monthlyPrice : null
    const avgCost = list.reduce((sum, item) => sum + item.providerCostUsd, 0) / list.length
    return {
      tier,
      userMonths: list.length,
      avgCredits: Math.round(list.reduce((sum, item) => sum + item.credits, 0) / list.length),
      avgProviderCostUsd: round(avgCost),
      maxProviderCostUsd: round(Math.max(...list.map((item) => item.providerCostUsd))),
      monthlyPriceUsd: price,
      avgMarginUsd: price === null ? null : round(price - avgCost),
      exhaustedUserMonths: list.filter((item) => item.exhausted).length,
    }
  }).sort((a, b) => a.tier.localeCompare(b.tier))

  return {
    operations: [...ops.values()]
      .map((op) => ({ ...op, providerCostUsd: round(op.providerCostUsd) }))
      .sort((a, b) => a.operationKind.localeCompare(b.operationKind) || a.origin.localeCompare(b.origin)),
    userMonths,
    tiers,
  }
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000
}
