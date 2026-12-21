import type { BillingInterval, PricingCardProps } from './PricingCard'

/**
 * The billing interval a `?checkout=<plan_key>` deep link asks for: a card's
 * annual key means annual, its monthly key monthly, anything else nothing.
 * PricingPlans owns the interval (PRC-003), so it must start on — and follow —
 * the interval the auto-checkout used; otherwise a retry after a failed
 * checkout would send the other interval's key.
 */
export function intervalForCheckoutParam(
  plans: Array<Pick<PricingCardProps, 'checkout'>>,
  requested: string | null | undefined,
): BillingInterval | null {
  if (!requested) return null
  for (const plan of plans) {
    if (plan.checkout?.annualPlanKey && plan.checkout.annualPlanKey === requested) return 'annual'
    if (plan.checkout?.planKey === requested) return 'monthly'
  }
  return null
}
