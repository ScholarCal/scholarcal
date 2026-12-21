import {
  PLAN_CATALOG,
  PLAN_TIERS,
  formatUsd,
  type PlanTier,
} from '../../../lib/billing/planCatalog'
import type { NativeSubscriptionPlan } from './storekit'

export type BillingCadence = 'monthly' | 'annual'

export const NATIVE_PLAN_TIERS = PLAN_TIERS

/** Developer accounts have unlimited access and never purchase through StoreKit. */
export function isDeveloperBillingTier(value: string | null | undefined): boolean {
  return (value ?? '').trim().toLowerCase() === 'dev'
}

export function normalizeNativePlanTier(value: string | null | undefined): PlanTier {
  if (value === 'max' || value === 'team_max') return 'max'
  if (value === 'pro' || value === 'team_pro') return 'pro'
  return 'free'
}

export function nativeSubscriptionPlan(
  tier: Exclude<PlanTier, 'free'>,
  cadence: BillingCadence,
): NativeSubscriptionPlan {
  return `${tier}_${cadence}`
}

export function catalogPlanPrice(tier: PlanTier, cadence: BillingCadence): string {
  const plan = PLAN_CATALOG[tier]
  const amount = cadence === 'annual' ? plan.annualPrice : plan.monthlyPrice
  return formatUsd(amount)
}

export function weeklyPlanBenefits(tier: PlanTier): string[] {
  const weekly = PLAN_CATALOG[tier].weekly
  return [
    // notes is null (unlimited) on every public tier — interpolating it
    // directly rendered "null new notes per week" on the subscription screen.
    weekly.notes === null ? 'Unlimited notes' : `${weekly.notes} new notes per week`,
    `${weekly.meetings} recorded ${weekly.meetings === 1 ? 'meeting' : 'meetings'} per week`,
    `${weekly.transcriptionMinutes} transcription minutes per week`,
    `${weekly.aiSchedulingCalls} AI scheduling calls per week`,
    // YouTube summaries and playlist ingestion are deliberately absent. The
    // iOS app has no surface for either, and the feature is blocked upstream
    // anyway — YouTube now refuses unauthenticated caption access. A paywall
    // may not sell what the app it is inside cannot do. The web catalog keeps
    // the allowances; this is only what iOS claims.
  ]
}

