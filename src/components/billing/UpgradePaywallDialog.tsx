'use client'

import Link from 'next/link'
import { Check, Clock3, Sparkles } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { usePurchaseUiState } from '@/hooks/useExternalPurchaseUi'
import { buildPaywallModel } from '@/lib/billing/paywall'
import type { UsageLimitPayload } from '@/lib/billing/usageLimit'
import { cn } from '@/lib/utils'

/**
 * PRC-005: the upgrade prompt shown instead of an error toast when a weekly
 * allowance blocks an action — first the Free tier's 4th meeting start.
 * Compares the plans above the user's (Plus and Pro for Free) from
 * PLAN_CATALOG, with checkout links that keep the internal plan keys.
 */
export function UpgradePaywallDialog({
  limit,
  onOpenChange,
}: {
  limit: UsageLimitPayload | null
  onOpenChange: (open: boolean) => void
}) {
  const purchaseUi = usePurchaseUiState()
  if (!limit) return null
  const model = buildPaywallModel(limit)
  const canCheckout = purchaseUi.ready && purchaseUi.externalPurchaseUiVisible

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" data-testid="upgrade-paywall">
        <DialogHeader className="text-left">
          <span className="mb-1 inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          <DialogTitle className="text-xl">{model.title}</DialogTitle>
          <DialogDescription>{model.description}</DialogDescription>
        </DialogHeader>

        {model.plans.length > 0 ? (
          <div className={cn('grid gap-3', model.plans.length > 1 && 'sm:grid-cols-2')}>
            {model.plans.map((plan) => (
              <section
                key={plan.plan}
                aria-label={`${plan.name} plan`}
                className={cn(
                  'flex flex-col rounded-xl border p-4',
                  plan.recommended ? 'border-primary bg-primary/5 shadow-sm' : 'bg-muted/30',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{plan.name}</h3>
                  {plan.recommended ? <Badge>Recommended</Badge> : null}
                </div>
                <p className="mt-1">
                  <span className="text-2xl font-bold">{plan.monthlyPrice}</span>
                  <span className="text-sm text-muted-foreground">/mo</span>
                  <span className="ml-2 text-xs text-muted-foreground">or {plan.annualPrice}/yr</span>
                </p>
                <ul className="mt-3 flex-1 space-y-1.5">
                  {plan.highlights.map((line) => (
                    <li key={line} className="flex items-start gap-2 text-sm">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                {canCheckout ? (
                  <Button asChild className="mt-4 w-full" variant={plan.recommended ? 'default' : 'outline'}>
                    <Link href={plan.href} onClick={() => onOpenChange(false)}>Upgrade to {plan.name}</Link>
                  </Button>
                ) : null}
              </section>
            ))}
          </div>
        ) : null}

        {purchaseUi.ready && purchaseUi.isNativeIos && model.plans.length > 0 ? (
          <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            Open Settings in the ScholarCal app to compare plans, or wait for the weekly reset.
          </p>
        ) : null}

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
            Existing recordings and notes stay available.
          </p>
          <div className="flex gap-2">
            {canCheckout ? (
              <Button asChild variant="ghost" size="sm">
                <Link href="/pricing" onClick={() => onOpenChange(false)}>Compare all plans</Link>
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Maybe later</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
