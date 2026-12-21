import { NextResponse } from 'next/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { user } = auth

    const serviceSupabase = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )

    // Provider periods can expire between webhook deliveries. Re-resolve the
    // mirrored user_settings tier on read so Billing never presents stale paid
    // access while the quota RPC has already (correctly) fallen back to Free.
    const { data: effectiveTier, error: refreshError } = await serviceSupabase.rpc('refresh_effective_billing_tier', {
      p_user_id: user.id,
    })
    if (refreshError) throw new Error(`Could not refresh billing entitlement: ${refreshError.message}`)

    const { data: providerRows, error: providerRowsError } = await serviceSupabase
      .from('billing_provider_subscriptions')
      .select('provider,product_key,billing_tier,status,current_period_end,grace_period_end,cancel_at_period_end,environment')
      .eq('user_id', user.id)
      .eq('environment', 'production')
      .order('current_period_end', { ascending: false })
    if (providerRowsError) throw new Error(`Could not load billing provider: ${providerRowsError.message}`)

    const activeProviderRows = (providerRows ?? []).filter((row) => {
      if (!['active', 'trialing', 'grace_period'].includes(row.status)) return false
      const end = row.status === 'grace_period'
        ? row.grace_period_end
        : row.current_period_end
      const endMs = typeof end === 'string' ? new Date(end).getTime() : Number.NaN
      return Number.isFinite(endMs) && endMs > Date.now()
    })
    const effectiveProvider = effectiveTier !== 'free'
      ? activeProviderRows.find((row) => row.billing_tier === effectiveTier) ?? null
      : null
    if (effectiveTier !== 'free' && !effectiveProvider) {
      throw new Error('Authoritative tier has no matching production provider row')
    }

    // Get subscription details via customer join
    let subscription: Record<string, unknown> | null = null

    if (effectiveProvider?.provider === 'stripe') {
      const { data: customer } = await serviceSupabase
        .from('stripe_customers')
        .select('customer_id')
        .eq('user_id', user.id)
        .is('deleted_at', null)
        .maybeSingle()
      if (!customer?.customer_id) throw new Error('Stripe entitlement has no customer mapping')
      const { data: sub } = await serviceSupabase
        .from('stripe_subscriptions')
        .select('subscription_id, price_id, status, current_period_start, current_period_end, cancel_at_period_end, payment_method_brand, payment_method_last4')
        .eq('customer_id', customer.customer_id)
        .maybeSingle()

      subscription = sub
    }

    const providerSubscription = effectiveProvider
      ? {
          status: effectiveProvider.status,
          current_period_end: Math.floor(new Date(
            effectiveProvider.status === 'grace_period'
              ? effectiveProvider.grace_period_end!
              : effectiveProvider.current_period_end!,
          ).getTime() / 1000),
          cancel_at_period_end: effectiveProvider.cancel_at_period_end,
          payment_method_brand: effectiveProvider.provider === 'stripe'
            ? subscription?.payment_method_brand ?? null
            : null,
          payment_method_last4: effectiveProvider.provider === 'stripe'
            ? subscription?.payment_method_last4 ?? null
            : null,
        }
      : null

    return NextResponse.json({
      tier: effectiveTier,
      billing_status: effectiveTier === 'free' ? 'inactive' : 'active',
      provider: effectiveProvider?.provider ?? null,
      product_key: effectiveProvider?.product_key ?? null,
      subscription: providerSubscription
        ? {
            status: providerSubscription.status,
            current_period_end: providerSubscription.current_period_end,
            cancel_at_period_end: providerSubscription.cancel_at_period_end,
            payment_method_brand: providerSubscription.payment_method_brand,
            payment_method_last4: providerSubscription.payment_method_last4,
          }
        : null,
    })
  } catch (err) {
    console.error('[billing/subscription] error:', err)
    return NextResponse.json({ error: 'Failed to fetch subscription' }, { status: 500 })
  }
}
