import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getWeeklyAllowance, type BillingTier } from '@/lib/billing/planCatalog'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

export type ProductTier = BillingTier
export type PlanLimits = {
  gmail_clean_max_items: number
  gmail_clean_max_mutations: number
  gmail_send_enabled: boolean
  gmail_send_daily_cap: number
  assistant_schedule_weekly_cap: number | null
}

type AutomationPlanLimits = Omit<PlanLimits, 'assistant_schedule_weekly_cap'>

const AUTOMATION_PLAN_LIMITS: Record<ProductTier, AutomationPlanLimits> = {
  free: { gmail_clean_max_items: 120, gmail_clean_max_mutations: 100, gmail_send_enabled: false, gmail_send_daily_cap: 0 },
  pro: { gmail_clean_max_items: 400, gmail_clean_max_mutations: 300, gmail_send_enabled: true, gmail_send_daily_cap: 50 },
  max: { gmail_clean_max_items: 1200, gmail_clean_max_mutations: 900, gmail_send_enabled: true, gmail_send_daily_cap: 250 },
  team_pro: { gmail_clean_max_items: 600, gmail_clean_max_mutations: 450, gmail_send_enabled: true, gmail_send_daily_cap: 90 },
  team_max: { gmail_clean_max_items: 1500, gmail_clean_max_mutations: 1200, gmail_send_enabled: true, gmail_send_daily_cap: 400 },
  dev: { gmail_clean_max_items: 5000, gmail_clean_max_mutations: 4000, gmail_send_enabled: true, gmail_send_daily_cap: 5000 },
}

export function planLimitsForTier(productTier: ProductTier): PlanLimits & { product_tier: ProductTier } {
  return {
    product_tier: productTier,
    ...AUTOMATION_PLAN_LIMITS[productTier],
    assistant_schedule_weekly_cap: getWeeklyAllowance(productTier, 'aiSchedulingCalls'),
  }
}

export async function requireUser(supabase: SupabaseClient) {
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user?.id) {
    return { user: null, response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  }
  return { user, response: null }
}

export async function getUserProductTier(_supabase: SupabaseClient, userId: string): Promise<ProductTier> {
  return resolveFreshBillingTier(userId)
}

export async function getUserTier(supabase: SupabaseClient, userId: string): Promise<'standard_user' | 'power_user'> {
  const productTier = await getUserProductTier(supabase, userId)
  return productTier === 'free' ? 'standard_user' : 'power_user'
}

export async function getPlanLimits(supabase: SupabaseClient, userId: string) {
  const productTier = await getUserProductTier(supabase, userId)
  return planLimitsForTier(productTier)
}

export async function insertAudit(
  supabase: SupabaseClient,
  userId: string,
  entityType: string,
  entityId: string,
  eventType: string,
  payload: Record<string, unknown> = {},
) {
  await supabase.from('audit_events').insert({
    user_id: userId,
    entity_type: entityType,
    entity_id: entityId,
    event_type: eventType,
    actor_type: 'user',
    actor_id: userId,
    payload,
  })
}
