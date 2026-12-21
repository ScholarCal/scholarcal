'use client'

import React, { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'

import { PricingCard, type BillingInterval, type PricingCardProps } from './PricingCard'
import { intervalForCheckoutParam } from './pricingInterval'
import { cn } from '@/lib/utils'

/**
 * The three plan cards with one page-level Monthly/Annual switch (PRC-003).
 * Each card keeps its own checkout logic; the switch only chooses which plan
 * key a card sends (pro_monthly vs pro_annual, etc.).
 *
 * A `?checkout=<plan_key>` link starts that checkout from the matching card;
 * the switch starts on (and follows) that key's interval so the cards and any
 * retry after a failed checkout use the same plan key.
 */
export function PricingPlans({ plans, annualSavingsLabel }: { plans: PricingCardProps[]; annualSavingsLabel?: string }) {
  const requestedCheckout = useSearchParams().get('checkout')
  const [interval, setInterval] = useState<BillingInterval>(() => intervalForCheckoutParam(plans, requestedCheckout) ?? 'monthly')

  useEffect(() => {
    const requested = intervalForCheckoutParam(plans, requestedCheckout)
    if (requested) setInterval(requested)
    // Only a new checkout param should move the switch, never a re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedCheckout])

  return (
    <div>
      <div className="mb-10 flex justify-center">
        <div
          role="radiogroup"
          aria-label="Billing interval"
          className="inline-flex items-center rounded-full border bg-muted/60 p-1 text-sm shadow-sm"
        >
          {(['monthly', 'annual'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={interval === option}
              onClick={() => setInterval(option)}
              className={cn(
                'inline-flex min-h-[40px] items-center gap-2 rounded-full px-5 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                interval === option ? 'bg-background text-foreground shadow' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {option === 'monthly' ? 'Monthly' : 'Annual'}
              {option === 'annual' && annualSavingsLabel ? (
                <span className="rounded-full bg-[#7C5CFF]/15 px-2 py-0.5 text-xs font-semibold text-[#7C5CFF] dark:text-[#B9A8FF]">{annualSavingsLabel}</span>
              ) : null}
            </button>
          ))}
        </div>
      </div>
      <div className="mx-auto grid max-w-6xl gap-6 pt-3 lg:grid-cols-3">
        {plans.map((plan) => <PricingCard key={plan.tier} {...plan} interval={interval} />)}
      </div>
    </div>
  )
}
