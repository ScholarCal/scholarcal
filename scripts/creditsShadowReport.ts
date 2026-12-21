/**
 * Credits shadow report (CRD-004). Admin-only: needs the service-role key.
 *
 * Usage (from the repo root):
 *
 *   npx tsx --env-file=<env file> scripts/creditsShadowReport.ts [--since 2026-11-01] [--json]
 *
 * Reads credit_operations (shadow mode) and each account's current billing
 * tier, then prints:
 *   1. per operation kind and origin: count, simulated credits, measured
 *      provider cost (and how many rows had a priced cost);
 *   2. simulated credits per account per month against the proposed monthly
 *      grant in force that month for its tier (free 100, pro/Plus 500, max/Pro
 *      1,200 in version 1), flagging months that used the whole grant;
 *   3. per tier: average credits, average and worst provider cost, list price
 *      and average margin per account-month.
 *
 * Read-only. Prints account ids, never names, emails, titles or transcripts.
 */

import { createClient } from '@supabase/supabase-js'
import { BILLING_TIERS, PLAN_CATALOG, publicPlanTierForBillingTier, type BillingTier } from '@/lib/billing/planCatalog'
import { buildShadowReport, grantResolverFromRows, proposedGrantResolver, type ShadowOperationRow } from '@/lib/credits/shadowReport'

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const PAGE = 1000

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (admin-only report)')
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) as any
  const since = arg('since') ?? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 2, 1)).toISOString()

  const rows: ShadowOperationRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('credit_operations')
      .select('operation_kind,origin,actual_credits,provider_cost_usd,created_at,credit_wallets!inner(account_id)')
      .eq('mode', 'shadow')
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`credit_operations: ${error.message}`)
    for (const row of data ?? []) {
      rows.push({
        account_id: row.credit_wallets.account_id,
        operation_kind: row.operation_kind,
        origin: row.origin,
        actual_credits: row.actual_credits,
        provider_cost_usd: row.provider_cost_usd,
        created_at: row.created_at,
      })
    }
    if (!data || data.length < PAGE) break
  }

  const accountIds = [...new Set(rows.map((row) => row.account_id))]
  const tiers = new Map<string, BillingTier>()
  for (let index = 0; index < accountIds.length; index += 200) {
    const { data, error } = await db
      .from('user_settings')
      .select('user_id,billing_tier')
      .in('user_id', accountIds.slice(index, index + 200))
    if (error) throw new Error(`user_settings: ${error.message}`)
    for (const row of data ?? []) {
      if ((BILLING_TIERS as readonly string[]).includes(row.billing_tier)) tiers.set(row.user_id, row.billing_tier)
    }
  }

  // Grants resolved per account-month from their effective ranges.
  const { data: grantRows } = await db
    .from('credit_plan_grants')
    .select('billing_tier,version,monthly_credits,effective_from,effective_to')
  const grantFor = grantRows?.length ? grantResolverFromRows(grantRows) : proposedGrantResolver

  const report = buildShadowReport(rows, (id: string) => tiers.get(id) ?? 'free', grantFor)

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ since, rows: rows.length, ...report }, null, 2))
    return
  }

  const label = (tier: BillingTier) => {
    const plan = publicPlanTierForBillingTier(tier)
    return plan ? `${tier} (${PLAN_CATALOG[plan].name})` : tier
  }
  console.log(`Credits shadow report since ${since} — ${rows.length} operations\n`)
  console.log('Per operation')
  console.table(report.operations.map((op) => ({
    operation: op.operationKind,
    origin: op.origin,
    count: op.count,
    credits: op.credits,
    provider_usd: op.providerCostUsd,
    priced_rows: op.pricedCount,
  })))
  console.log('Per account and month (simulated credits vs proposed grant)')
  console.table(report.userMonths.map((item) => ({
    month: item.month,
    account: item.accountId,
    tier: label(item.tier),
    credits: item.credits,
    grant: item.grant ?? 'unlimited',
    pct_of_grant: item.percentOfGrant ?? '-',
    grant_used_up: item.exhausted ? 'YES' : '',
    provider_usd: Math.round(item.providerCostUsd * 10_000) / 10_000,
  })))
  console.log('Per tier (provider cost and margin per account-month)')
  console.table(report.tiers.map((tier) => ({
    tier: label(tier.tier),
    account_months: tier.userMonths,
    avg_credits: tier.avgCredits,
    avg_provider_usd: tier.avgProviderCostUsd,
    max_provider_usd: tier.maxProviderCostUsd,
    list_price_usd: tier.monthlyPriceUsd ?? '-',
    avg_margin_usd: tier.avgMarginUsd ?? '-',
    months_out_of_credits: tier.exhaustedUserMonths,
  })))
  console.log('Margins exclude payment fees, storage, hosting and realtime captions; unpriced models (see CREDITS_MODEL_PRICES_JSON) count as $0.')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
