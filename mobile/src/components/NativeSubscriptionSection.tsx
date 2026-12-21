import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Browser } from '@capacitor/browser'
import { Capacitor } from '@capacitor/core'
import { Check, Crown, LoaderCircle, RefreshCw, Sparkles } from 'lucide-react'

import { PLAN_CATALOG, type PlanTier } from '../../../lib/billing/planCatalog'
import { apiJson, API_ORIGIN } from '../lib/api'
import {
  claimNativeSubscriptionPurchase,
  getNativeSubscriptionProducts,
  manageNativeSubscriptions,
  markNativeSubscriptionPurchasePending,
  nativeProductIdForPlan,
  purchaseNativeSubscription,
  restoreNativeSubscriptions,
  type NativeSubscriptionPlan,
} from '../lib/storekit'
import {
  NATIVE_PLAN_TIERS,
  catalogPlanPrice,
  isDeveloperBillingTier,
  nativeSubscriptionPlan,
  normalizeNativePlanTier,
  weeklyPlanBenefits,
  type BillingCadence,
} from '../lib/nativeSubscriptionCatalog'
import { blocksNativeStoreKitPurchase } from '../lib/nativePurchaseEligibility'

type SubscriptionSummary = {
  tier: string
  billing_status: string
  provider: string | null
  product_key: string | null
  subscription: {
    status: string
    current_period_end: number | null
    cancel_at_period_end: boolean
  } | null
}

type NativeSubscriptionSectionProps = {
  focus?: boolean
}

const SUBSCRIPTION_UPDATED_EVENT = 'scholarcal:subscription-updated'

function cadenceLabel(cadence: BillingCadence) {
  return cadence === 'annual' ? 'year' : 'month'
}

function renewalLabel(summary: SubscriptionSummary | null): string | null {
  const seconds = summary?.subscription?.current_period_end
  if (!seconds) return null
  const date = new Date(seconds * 1_000)
  if (Number.isNaN(date.getTime())) return null
  const action = summary?.subscription?.cancel_at_period_end ? 'Access until' : 'Renews'
  return `${action} ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
}

function externallyManagedCopy(provider: string | null): string {
  if (provider === 'stripe') {
    return 'This plan is billed through Stripe and is already active here. Manage it through the provider where it was purchased.'
  }
  if (provider === 'admin') {
    return 'This access was assigned by a ScholarCal administrator. Contact your administrator or ScholarCal support to change it.'
  }
  return 'This paid plan is managed outside the App Store. Manage it through the provider where it was purchased.'
}

export function NativeSubscriptionSection({ focus = false }: NativeSubscriptionSectionProps) {
  const sectionRef = useRef<HTMLElement>(null)
  const nativeIos = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios'
  const [cadence, setCadence] = useState<BillingCadence>('monthly')
  const [summary, setSummary] = useState<SubscriptionSummary | null>(null)
  const [products, setProducts] = useState<Awaited<ReturnType<typeof getNativeSubscriptionProducts>>>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<NativeSubscriptionPlan | 'restore' | 'manage' | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await apiJson<SubscriptionSummary>('/api/billing/subscription')
      setSummary(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load your subscription.')
    }

    if (nativeIos) {
      try {
        setProducts(await getNativeSubscriptionProducts())
      } catch (cause) {
        setProducts([])
        setError((current) => current ?? (cause instanceof Error ? cause.message : 'Unable to load App Store plans.'))
      }
    }
    setLoading(false)
  }, [nativeIos])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const onUpdated = () => { void load() }
    window.addEventListener(SUBSCRIPTION_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(SUBSCRIPTION_UPDATED_EVENT, onUpdated)
  }, [load])
  useEffect(() => {
    if (!focus) return
    const frame = requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      sectionRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [focus])

  const currentTier = normalizeNativePlanTier(summary?.tier)
  const developerTier = isDeveloperBillingTier(summary?.tier)
  const currentTierName = developerTier ? 'Developer' : PLAN_CATALOG[currentTier].name
  const managedOutsideAppStore = summary ? blocksNativeStoreKitPurchase(summary) : false
  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products])
  const renewal = renewalLabel(summary)

  const purchase = async (plan: NativeSubscriptionPlan) => {
    setBusy(plan); setError(null); setMessage(null)
    let purchaseClaimToken: string | null = null
    try {
      // Re-check immediately before invoking StoreKit. The server cannot undo
      // an App Store charge after the native purchase sheet is confirmed.
      const latest = await apiJson<SubscriptionSummary>('/api/billing/subscription')
      setSummary(latest)
      if (blocksNativeStoreKitPurchase(latest)) {
        throw new Error(externallyManagedCopy(latest.provider))
      }
      // The server serializes this account against Stripe and other devices
      // immediately before the native sheet is presented.
      const claim = await claimNativeSubscriptionPurchase(plan)
      purchaseClaimToken = claim.claim_token
      const result = await purchaseNativeSubscription(plan, purchaseClaimToken)
      if (result.status === 'cancelled') {
        // Cancellation is client-observed and therefore cannot release a
        // server commerce claim. Its short open lease expires naturally.
        purchaseClaimToken = null
        setMessage('Purchase cancelled. Nothing was charged.')
      } else if (result.status === 'pending') {
        // Approval can complete later; retain the commerce lease until StoreKit
        // reports the final transaction so Stripe cannot overlap immediately.
        const pendingClaimToken = purchaseClaimToken
        purchaseClaimToken = null
        await markNativeSubscriptionPurchasePending(pendingClaimToken)
        setMessage('Your purchase is pending App Store approval.')
      } else {
        purchaseClaimToken = null // consumed atomically by the verified sync
        if (result.entitlement?.tier === 'free') {
          throw new Error('The App Store transaction was verified, but this test environment does not activate production ScholarCal access.')
        }
        setMessage('Your ScholarCal subscription is active.')
        window.dispatchEvent(new CustomEvent(SUBSCRIPTION_UPDATED_EVENT))
      }
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to complete the App Store purchase.')
    } finally { setBusy(null) }
  }

  const restore = async () => {
    setBusy('restore'); setError(null); setMessage(null)
    try {
      const restored = await restoreNativeSubscriptions()
      const sandboxOnly = restored.tier === 'free'
        && restored.subscriptions.some((subscription) => subscription.environment === 'sandbox')
      setMessage(sandboxOnly
        ? 'Test-environment purchases were verified, but they do not activate production ScholarCal access.'
        : restored.tier === 'free'
          ? 'No active App Store subscription was found.'
          : 'App Store purchases restored.')
      window.dispatchEvent(new CustomEvent(SUBSCRIPTION_UPDATED_EVENT))
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to restore App Store purchases.')
    } finally { setBusy(null) }
  }

  const manage = async () => {
    setBusy('manage'); setError(null); setMessage(null)
    try {
      const result = await manageNativeSubscriptions()
      setMessage(result.status === 'presented'
        ? 'Subscription management opened in the App Store.'
        : 'Manage this subscription from the Subscriptions section of the App Store on this Mac.')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to open App Store subscription management.')
    } finally { setBusy(null) }
  }

  const openLegal = (path: '/terms' | '/privacy') => {
    void Browser.open({ url: `${API_ORIGIN}${path}`, presentationStyle: 'popover' })
  }

  return <section className={`settings-section native-subscription-section${focus ? ' focused' : ''}`} ref={sectionRef} tabIndex={-1} aria-labelledby="native-subscription-heading">
    <div className="subscription-title-row">
      <div><p className="eyebrow">MEMBERSHIP</p><h2 id="native-subscription-heading">ScholarCal plans</h2></div>
      <span className={`subscription-tier-badge ${summary ? (developerTier ? 'max' : currentTier) : ''}`}>{loading ? 'Loading…' : summary ? currentTierName : 'Unavailable'}</span>
    </div>
    <div className="subscription-status-card">
      <div className="subscription-status-icon"><Crown /></div>
      <div className="setting-main"><strong>{summary ? `${currentTierName} plan` : 'Subscription status unavailable'}</strong><small>{summary ? (developerTier ? 'Unlimited access to every ScholarCal feature' : renewal ?? (currentTier === 'free' ? 'Weekly limits reset automatically' : 'Paid access is active')) : 'Reconnect and retry before starting a purchase'}</small></div>
      {nativeIos && summary?.provider === 'app_store' ? <button className="button compact secondary" type="button" disabled={busy !== null} onClick={() => void manage()}>{busy === 'manage' ? <LoaderCircle className="spin" /> : null} Manage</button> : null}
    </div>
    {managedOutsideAppStore ? <div className="notice"><Check /> {externallyManagedCopy(summary?.provider ?? null)}</div> : null}
    {message ? <div className="notice success"><Check /> {message}</div> : null}
    {error ? <div className="notice error">{error}</div> : null}

    <div className="subscription-cadence" role="group" aria-label="Billing period">
      <button type="button" className={cadence === 'monthly' ? 'active' : ''} aria-pressed={cadence === 'monthly'} onClick={() => setCadence('monthly')}>Monthly</button>
      <button type="button" className={cadence === 'annual' ? 'active' : ''} aria-pressed={cadence === 'annual'} onClick={() => setCadence('annual')}>Annual <span>2 months included</span></button>
    </div>

    <div className="native-plan-list">
      {NATIVE_PLAN_TIERS.map((tier: PlanTier) => {
        const paidTier = tier === 'free' ? null : tier
        const planKey = paidTier ? nativeSubscriptionPlan(paidTier, cadence) : null
        const productId = planKey ? nativeProductIdForPlan(planKey) : ''
        const storeProduct = productId ? productById.get(productId) : undefined
        const current = summary !== null && !developerTier && tier === currentTier
        const price = tier === 'free'
          ? '$0'
          : nativeIos
            ? (storeProduct?.displayPrice ?? 'Unavailable')
            : catalogPlanPrice(tier, cadence)
        const purchasing = planKey !== null && busy === planKey
        return <article className={`native-plan-card ${tier}${current ? ' current' : ''}`} key={tier}>
          <div className="native-plan-heading"><div><span>{PLAN_CATALOG[tier].name}</span>{tier === 'pro' ? <small>Most popular</small> : null}</div><strong>{price}<small>/{cadenceLabel(cadence)}</small></strong></div>
          <ul>{weeklyPlanBenefits(tier).map((benefit) => <li key={benefit}><Check /> {benefit}</li>)}</ul>
          {current
            ? <button className="button full secondary" type="button" disabled><Check /> Current plan</button>
            : planKey && nativeIos && !managedOutsideAppStore
              ? <button className="button full primary" type="button" disabled={loading || !summary || busy !== null || !storeProduct} onClick={() => void purchase(planKey)}>{purchasing ? <LoaderCircle className="spin" /> : <Sparkles />} {!summary && !loading ? 'Subscription status unavailable' : storeProduct ? `${currentTier === 'free' ? 'Choose' : 'Switch to'} ${PLAN_CATALOG[tier].name}` : loading ? 'Loading App Store…' : 'Unavailable in this build'}</button>
              : null}
        </article>
      })}
    </div>

    {nativeIos ? <button className="button full secondary subscription-restore" type="button" disabled={busy !== null} onClick={() => void restore()}>{busy === 'restore' ? <LoaderCircle className="spin" /> : <RefreshCw />} Restore App Store purchases</button> : <p className="subscription-platform-note">App Store purchasing is available in the ScholarCal app for iPhone and iPad.</p>}
    <p className="subscription-disclosure">Payment is charged to your Apple ID after confirmation. Subscriptions renew automatically unless cancelled at least 24 hours before the current period ends. Manage or cancel from your App Store account.</p>
    <div className="subscription-legal"><button type="button" onClick={() => openLegal('/terms')}>Terms of Use</button><span>·</span><button type="button" onClick={() => openLegal('/privacy')}>Privacy Policy</button></div>
  </section>
}
