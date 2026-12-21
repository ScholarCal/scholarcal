'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Clock3, CreditCard, ExternalLink, Loader2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { toast } from '@/components/ui/use-toast'
import { usePurchaseUiState } from '@/hooks/useExternalPurchaseUi'
import {
  formatUsageReset,
  normalizeUsageFeature,
  parseEntitlementsResponse,
  usageFeatureLabel,
  type EntitlementsResponse,
} from '@/lib/billing/usageLimit'
import { billingTierDisplayName } from '@/lib/billing/planCatalog'

type SubscriptionData = {
  tier: string
  billing_status: string
  provider: 'stripe' | 'app_store' | 'admin' | null
  product_key: string | null
  subscription: {
    status: string
    current_period_end: number | null
    cancel_at_period_end: boolean
    payment_method_brand: string | null
    payment_method_last4: string | null
  } | null
}
// Internal keys stay pro/max; users see Plus/Pro (PRC-001).
const TIER_LABELS: Record<string, string> = Object.fromEntries(
  ['free', 'pro', 'max', 'team_pro', 'team_max', 'dev'].map((tier) => [tier, billingTierDisplayName(tier)]),
)

const TIER_COLORS: Record<string, string> = {
  free: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200',
  pro: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
  max: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200',
  team_pro: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200',
  team_max: 'bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-200',
  dev: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
}

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  trialing: 'Trial',
  past_due: 'Past due',
  canceled: 'Canceled',
  unpaid: 'Unpaid',
  incomplete: 'Incomplete',
  not_started: 'Not started',
  inactive: 'Inactive',
}

const FEATURE_ORDER = ['notes', 'meetings', 'transcription_minutes', 'ai_scheduling']

function formatUnixDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

function trialDaysRemaining(periodEnd: number): number {
  return Math.max(0, Math.ceil((periodEnd - Date.now() / 1000) / 86400))
}

export function BillingSettings() {
  const purchaseUi = usePurchaseUiState()
  const [data, setData] = useState<SubscriptionData | null>(null)
  const [entitlements, setEntitlements] = useState<EntitlementsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [portalLoading, setPortalLoading] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function load() {
      const [subscriptionResult, entitlementResult] = await Promise.allSettled([
        fetch('/api/billing/subscription', { credentials: 'include' }),
        fetch('/api/billing/entitlements', { credentials: 'include' }),
      ])

      if (cancelled) return

      if (subscriptionResult.status === 'fulfilled' && subscriptionResult.value.ok) {
        const body = await subscriptionResult.value.json().catch(() => null) as SubscriptionData | null
        if (!cancelled && body) setData(body)
      }

      if (entitlementResult.status === 'fulfilled' && entitlementResult.value.ok) {
        const body = await entitlementResult.value.json().catch(() => null)
        const parsed = parseEntitlementsResponse(body)
        if (!cancelled && parsed) setEntitlements(parsed)
      }

      if (!cancelled) setLoading(false)
    }

    void load()
    return () => { cancelled = true }
  }, [])

  const orderedEntitlements = useMemo(() => {
    if (!entitlements) return []
    return [...entitlements.entitlements].sort((left, right) => {
      const leftIndex = FEATURE_ORDER.indexOf(normalizeUsageFeature(left.feature))
      const rightIndex = FEATURE_ORDER.indexOf(normalizeUsageFeature(right.feature))
      return (leftIndex < 0 ? FEATURE_ORDER.length : leftIndex) - (rightIndex < 0 ? FEATURE_ORDER.length : rightIndex)
    })
  }, [entitlements])

  const handleManageSubscription = async () => {
    setPortalLoading(true)
    try {
      const response = await fetch('/api/billing/portal', { method: 'POST', credentials: 'include' })
      const body = await response.json().catch(() => ({})) as { url?: string; error?: string }
      if (!response.ok || !body.url) {
        toast({ title: 'Error', description: body.error ?? 'Could not open billing portal.', variant: 'destructive' })
        return
      }
      window.location.href = body.url
    } catch {
      toast({ title: 'Error', description: 'Could not open billing portal.', variant: 'destructive' })
    } finally {
      setPortalLoading(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center py-16 text-sm text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading billing info…</div>
  }

  const tier = data?.tier ?? entitlements?.tier ?? 'free'
  const subscription = data?.subscription
  const status = subscription?.status ?? data?.billing_status ?? 'inactive'
  const isFree = tier === 'free'
  const isPastDue = status === 'past_due'
  const isCanceled = subscription?.cancel_at_period_end === true
  const isStripeManaged = data?.provider === 'stripe'
    || (!data?.provider && !isFree && Boolean(subscription))

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold"><CreditCard className="h-5 w-5" /> Subscription</h2>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Plan</span>
            <Badge className={TIER_COLORS[tier] ?? TIER_COLORS.free} variant="secondary">{TIER_LABELS[tier] ?? tier}</Badge>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">Status</span>
            <div className="flex items-center gap-2">
              {isPastDue ? <AlertTriangle className="h-4 w-4 text-amber-500" /> : null}
              <span className={`text-sm font-medium ${isPastDue ? 'text-amber-600' : ''}`}>
                {STATUS_LABELS[status] ?? status}
                {status === 'trialing' && subscription?.current_period_end
                  ? ` (${trialDaysRemaining(subscription.current_period_end)} days left)`
                  : ''}
              </span>
            </div>
          </div>

          {subscription?.current_period_end && !isFree ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{isCanceled ? 'Cancels on' : 'Renews on'}</span>
              <span className="text-sm">{formatUnixDate(subscription.current_period_end)}</span>
            </div>
          ) : null}

          {subscription?.payment_method_brand && subscription.payment_method_last4 ? (
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Payment method</span>
              <span className="text-sm capitalize">{subscription.payment_method_brand} ending in {subscription.payment_method_last4}</span>
            </div>
          ) : null}
        </div>
      </Card>

      <Card className="p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">This week</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">Creating and AI actions count here. Reading and editing existing work do not.</p>
          </div>
          <Clock3 className="h-5 w-5 shrink-0 text-muted-foreground" />
        </div>

        {orderedEntitlements.length > 0 ? (
          <div className="space-y-4">
            {orderedEntitlements.map((entitlement) => {
              const feature = usageFeatureLabel(entitlement.feature)
              const limit = entitlement.limit
              const remaining = entitlement.remaining
              const unlimited = limit === null
              const percentage = limit === null
                ? 0
                : limit > 0
                ? Math.min(100, Math.round((entitlement.used / limit) * 100))
                : 100
              return <div key={entitlement.feature}>
                <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                  <span className="capitalize">{feature}</span>
                  <span className="tabular-nums text-muted-foreground">{entitlement.used.toLocaleString()} / {limit === null ? 'Unlimited' : limit.toLocaleString()}</span>
                </div>
                <Progress value={percentage} className="h-2" aria-label={unlimited ? `${entitlement.used} ${feature} used, unlimited plan` : `${entitlement.used} of ${limit} ${feature} used`} />
                <p className="mt-1 text-[11px] text-muted-foreground">{remaining === null ? 'Unlimited' : remaining.toLocaleString()} remaining · resets {formatUsageReset(entitlement.reset_at)}</p>
              </div>
            })}
          </div>
        ) : (
          <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">Weekly usage is temporarily unavailable. Your plan and saved work are unaffected.</p>
        )}
      </Card>

      {purchaseUi.ready && purchaseUi.externalPurchaseUiVisible ? (
        <div className="flex flex-wrap gap-3">
          {!isFree && isStripeManaged ? (
            <Button onClick={handleManageSubscription} disabled={portalLoading} className="gap-2">
              {portalLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
              Manage subscription
            </Button>
          ) : !isFree && data?.provider === 'app_store' ? (
            <Button asChild className="gap-2">
              <a href="https://apps.apple.com/account/subscriptions" target="_blank" rel="noreferrer">
                <ExternalLink className="h-4 w-4" /> Manage with Apple
              </a>
            </Button>
          ) : !isFree && data?.provider === 'admin' ? (
            <p className="text-sm text-muted-foreground">This plan is managed by ScholarCal.</p>
          ) : (
            <Button asChild><a href="/pricing">Upgrade plan</a></Button>
          )}
        </div>
      ) : purchaseUi.ready && purchaseUi.isNativeIos ? (
        <Card className="p-4">
          <h3 className="text-sm font-semibold">App Store subscriptions</h3>
          <p className="mt-1 text-sm text-muted-foreground">Choose, restore, or manage your plan from Settings in the ScholarCal app. Web checkout is not shown on iOS.</p>
        </Card>
      ) : null}

      {purchaseUi.externalPurchaseUiVisible && isPastDue ? (
        <p className="text-sm text-amber-600">Your payment failed. Update your payment method to avoid service interruption.</p>
      ) : null}
    </div>
  )
}
