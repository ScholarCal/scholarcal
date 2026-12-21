'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Check } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { usePurchaseUiState } from '@/hooks/useExternalPurchaseUi'

export type BillingInterval = 'monthly' | 'annual'

export type PricingFeatureLine = string | { text: string; highlight?: boolean }

export interface PricingCardProps {
  tier: string
  price: string
  annualPrice?: string
  description: string
  /** Short positioning line under the name; replaces description when set. */
  tagline?: string
  /** "Everything in Free, plus:" above the feature list. */
  inheritsLabel?: string | null
  features: PricingFeatureLine[]
  /** Ribbon above the card, e.g. "Best value". */
  badge?: string
  /** Shown under the price on the monthly interval (e.g. "or $39 billed yearly"). */
  monthlyNote?: string
  /** Shown under the price on the annual interval (e.g. "$3.25/mo · save 18%"). */
  annualNote?: string
  /** When set, the page-level toggle owns the interval and the card hides its own. */
  interval?: BillingInterval
  cta: { label: string; href: string }
  checkout?: {
    planKey: string
    annualPlanKey?: string
    mode?: 'subscription' | 'payment'
    quantity?: number
  }
  highlighted?: boolean
}

const CHECKOUT_SOURCES = new Set(['pricing', 'extension', 'web', 'desktop', 'limit'])
const CHECKOUT_FEATURES = new Set(['notes_created', 'meetings_recorded', 'meeting_transcription_minutes', 'ai_scheduling'])

export function PricingCard({
  tier,
  price,
  annualPrice,
  description,
  features,
  tagline,
  inheritsLabel,
  badge,
  monthlyNote,
  annualNote,
  interval: controlledInterval,
  cta,
  checkout,
  highlighted,
}: PricingCardProps) {
  const purchaseUi = usePurchaseUiState()
  const [loading, setLoading] = useState(false)
  const [ownInterval, setInterval] = useState<BillingInterval>('monthly')
  const interval = controlledInterval ?? ownInterval
  const searchParams = useSearchParams()
  const autoCheckoutTriggeredRef = useRef(false)

  const requestedSource = searchParams.get('source')
  const requestedFeature = searchParams.get('feature')
  const checkoutSource = requestedSource && CHECKOUT_SOURCES.has(requestedSource) ? requestedSource : 'pricing'
  const checkoutFeature = requestedFeature && CHECKOUT_FEATURES.has(requestedFeature) ? requestedFeature : null

  const startCheckout = async (planKey: string) => {
    if (!checkout || !purchaseUi.externalPurchaseUiVisible) return
    setLoading(true)
    try {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()

      if (!session) {
        const nextParams = new URLSearchParams({ checkout: planKey, source: checkoutSource })
        if (checkoutFeature) nextParams.set('feature', checkoutFeature)
        const nextPath = `/pricing?${nextParams.toString()}`
        window.location.href = `/auth/signin?next=${encodeURIComponent(nextPath)}`
        return
      }

      const safeOrigin = window.location.origin
      const cancelUrl = new URL('/pricing', safeOrigin)
      cancelUrl.searchParams.set('billing', 'cancelled')
      cancelUrl.searchParams.set('source', checkoutSource)
      if (checkoutFeature) cancelUrl.searchParams.set('feature', checkoutFeature)
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan_key: planKey,
          mode: checkout.mode ?? 'subscription',
          quantity: checkout.quantity ?? 1,
          success_url: `${safeOrigin}/dashboard?billing=success`,
          cancel_url: cancelUrl.toString(),
          source: checkoutSource,
          ...(checkoutFeature ? { feature: checkoutFeature } : {}),
        }),
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? `Checkout failed (${res.status})`)
      if (!data.url) throw new Error('Missing checkout URL')
      if (data.sessionId && data.purchaseClaimToken) {
        window.sessionStorage.setItem('scholarcal:stripe-checkout-claim', JSON.stringify({
          sessionId: data.sessionId,
          claimToken: data.purchaseClaimToken,
        }))
      }
      window.location.href = data.url
    } catch (error) {
      console.error('[checkout]', error)
      alert(error instanceof Error ? error.message : 'Failed to start checkout')
      setLoading(false)
    }
  }

  useEffect(() => {
    if (searchParams.get('billing') !== 'cancelled') return
    const raw = window.sessionStorage.getItem('scholarcal:stripe-checkout-claim')
    if (!raw) return
    window.sessionStorage.removeItem('scholarcal:stripe-checkout-claim')
    try {
      const claim = JSON.parse(raw) as { sessionId?: string; claimToken?: string }
      if (!claim.sessionId || !claim.claimToken) return
      void fetch('/api/billing/checkout/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: claim.sessionId, claim_token: claim.claimToken }),
      })
    } catch {
      // Malformed session storage is non-authoritative; the Stripe session and
      // server lease still expire automatically after the bounded window.
    }
  }, [searchParams])

  const selectedPlanKey = interval === 'annual' && checkout?.annualPlanKey
    ? checkout.annualPlanKey
    : checkout?.planKey

  useEffect(() => {
    if (!checkout || !purchaseUi.externalPurchaseUiVisible || autoCheckoutTriggeredRef.current) return
    const requestedPlan = searchParams.get('checkout')
    if (requestedPlan !== checkout.planKey && requestedPlan !== checkout.annualPlanKey) return

    autoCheckoutTriggeredRef.current = true
    // A controlled card follows PricingPlans, which already chose the interval
    // from the same param; only a standalone card keeps its own.
    if (requestedPlan === checkout.annualPlanKey && !controlledInterval) setInterval('annual')
    void startCheckout(requestedPlan)
    // The checkout configuration is static for each rendered card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkout, controlledInterval, purchaseUi.externalPurchaseUiVisible, searchParams])

  const isPaid = Boolean(checkout)
  const displayedPrice = interval === 'annual' && annualPrice ? annualPrice : price
  const lines = features.map((feature) => (typeof feature === 'string' ? { text: feature } : feature))

  return (
    <Card
      className={cn(
        'relative flex flex-col transition-shadow',
        highlighted
          ? 'border-[#7C5CFF]/70 bg-gradient-to-b from-[#7C5CFF]/15 via-card to-card shadow-xl shadow-[#7C5CFF]/10 ring-1 ring-[#7C5CFF]/40'
          : 'hover:shadow-md',
      )}
      aria-label={`${tier} plan`}
    >
      {badge ? (
        <div className="absolute -top-3 left-1/2 -translate-x-1/2">
          <Badge className="whitespace-nowrap border-transparent bg-[#7C5CFF] px-3 py-1 text-xs text-white shadow-sm hover:bg-[#7C5CFF]">{badge}</Badge>
        </div>
      ) : null}
      <CardHeader className={cn(badge && 'pt-8')}>
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl">{tier}</CardTitle>
          {highlighted && !badge ? <Badge>Popular</Badge> : null}
        </div>
        {tagline ? <CardDescription className="min-h-[2.5rem]">{tagline}</CardDescription> : null}

        {isPaid && annualPrice && !controlledInterval ? (
          <div className="mt-3 grid grid-cols-2 rounded-lg bg-muted p-1 text-xs" role="group" aria-label={`${tier} billing interval`}>
            <button
              type="button"
              className={cn('rounded-md px-2 py-1.5 font-medium transition-colors', interval === 'monthly' && 'bg-background shadow-sm')}
              aria-pressed={interval === 'monthly'}
              onClick={() => setInterval('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              className={cn('rounded-md px-2 py-1.5 font-medium transition-colors', interval === 'annual' && 'bg-background shadow-sm')}
              aria-pressed={interval === 'annual'}
              onClick={() => setInterval('annual')}
            >
              Annual
            </button>
          </div>
        ) : null}

        <div className="mt-4 flex items-baseline gap-1">
          <span className="text-4xl font-bold tracking-tight">{displayedPrice}</span>
          {isPaid ? <span className="text-sm text-muted-foreground">/{interval === 'annual' ? 'year' : 'month'}</span> : <span className="text-sm text-muted-foreground">forever</span>}
        </div>
        <p className="min-h-[1.25rem] text-xs text-muted-foreground">
          {isPaid
            ? interval === 'annual'
              ? annualNote ?? 'Billed once a year'
              : monthlyNote ?? null
            : 'No card required'}
        </p>
        {!tagline ? <CardDescription className="mt-2">{description}</CardDescription> : null}
      </CardHeader>

      <CardContent className="flex flex-1 flex-col">
        {checkout ? (
          purchaseUi.ready && purchaseUi.externalPurchaseUiVisible ? (
            <Button
              className="w-full"
              size="lg"
              variant={highlighted ? 'default' : 'outline'}
              onClick={() => selectedPlanKey && void startCheckout(selectedPlanKey)}
              disabled={loading || !selectedPlanKey}
            >
              {loading ? 'Redirecting…' : cta.label}
            </Button>
          ) : purchaseUi.ready && purchaseUi.isNativeIos ? (
            <div className="rounded-lg border bg-muted/40 p-3 text-center text-xs leading-relaxed text-muted-foreground">
              Choose or manage a plan from Settings in the ScholarCal app. Web checkout is not shown on iOS.
            </div>
          ) : (
            <Button className="w-full" size="lg" variant="outline" disabled>Checking purchase options…</Button>
          )
        ) : (
          <Button asChild className="w-full" size="lg" variant={highlighted ? 'default' : 'outline'}>
            <Link href={cta.href}>{cta.label}</Link>
          </Button>
        )}

        <div className="mt-6 border-t pt-5">
          {inheritsLabel ? <p className="mb-3 text-sm font-medium">{inheritsLabel}</p> : null}
          <ul className="space-y-2.5">
            {lines.map((line) => (
              <li key={line.text} className="flex items-start gap-2.5 text-sm">
                <span
                  className={cn(
                    'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full',
                    line.highlight ? 'bg-[#7C5CFF] text-white' : 'bg-primary/15 text-primary',
                  )}
                  aria-hidden="true"
                >
                  <Check className="h-3 w-3" />
                </span>
                <span className={cn(line.highlight && 'font-medium')}>{line.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  )
}
