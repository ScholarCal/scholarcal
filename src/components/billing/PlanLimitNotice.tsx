'use client'

import Link from 'next/link'
import { Clock3, Sparkles, X } from 'lucide-react'

import {
  formatUsageReset,
  recommendedPlanName,
  safeUpgradeUrl,
  usageFeatureLabel,
  type UsageLimitPayload,
} from '@/lib/billing/usageLimit'
import { usePurchaseUiState } from '@/hooks/useExternalPurchaseUi'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

export function PlanLimitNotice({
  limit,
  compact = false,
  onDismiss,
}: {
  limit: UsageLimitPayload
  compact?: boolean
  onDismiss?: () => void
}) {
  const purchaseUi = usePurchaseUiState()
  const feature = usageFeatureLabel(limit.feature)
  const percentage = limit.limit > 0 ? Math.min(100, Math.round((limit.used / limit.limit) * 100)) : 100
  const planName = recommendedPlanName(limit.recommended_plan)

  return (
    <section
      className={cn(
        'relative rounded-xl border border-primary/25 bg-primary/5 text-foreground shadow-sm',
        compact ? 'p-3' : 'p-4',
      )}
      aria-live="polite"
      data-testid="plan-limit-notice"
    >
      {onDismiss ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute right-1.5 top-1.5 h-7 w-7 text-muted-foreground"
          aria-label="Dismiss usage limit notice"
          onClick={onDismiss}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      ) : null}
      <div className="flex items-start gap-2.5 pr-7">
        <span className="mt-0.5 rounded-full bg-primary/10 p-1.5 text-primary">
          <Sparkles className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Weekly {feature} limit reached</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            You used {limit.used} of {limit.limit} this week. Existing work stays available to read and edit.
          </p>
        </div>
      </div>

      <Progress value={percentage} className="mt-3 h-1.5" aria-label={`${limit.used} of ${limit.limit} ${feature} used`} />
      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Clock3 className="h-3.5 w-3.5" />
        Resets {formatUsageReset(limit.reset_at)}
      </div>

      {purchaseUi.ready && purchaseUi.externalPurchaseUiVisible && planName ? (
        <Button asChild size="sm" className="mt-3 w-full">
          <Link href={safeUpgradeUrl(limit)}>Upgrade to {planName}</Link>
        </Button>
      ) : purchaseUi.ready && purchaseUi.isNativeIos && planName ? (
        <p className="mt-3 rounded-lg bg-background/70 px-3 py-2 text-xs text-muted-foreground">
          Open Settings in the ScholarCal app to compare {planName} with your current plan, or wait for the weekly reset.
        </p>
      ) : purchaseUi.ready && !planName ? (
        <p className="mt-3 rounded-lg bg-background/70 px-3 py-2 text-xs text-muted-foreground">
          You are already on the highest plan. Your allowance will reset automatically this week.
        </p>
      ) : null}
    </section>
  )
}
