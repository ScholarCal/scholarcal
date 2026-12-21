import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { claimBillingPurchase } from '@/lib/billing/purchaseClaims'

const claimSchema = z.object({
  provider: z.literal('app_store'),
  plan_key: z.enum(['pro_monthly', 'pro_annual', 'max_monthly', 'max_annual']),
}).strict()
const pendingSchema = z.object({ claim_token: z.string().uuid() }).strict()

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = claimSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid purchase claim' }, { status: 400 })

  try {
    const decision = await claimBillingPurchase({
      db: createAdminClient() as any,
      userId: auth.user.id,
      provider: parsed.data.provider,
      planKey: parsed.data.plan_key,
    })
    if (decision.outcome === 'subscription_conflict') {
      return NextResponse.json({
        error: 'This account already has a subscription managed by another provider.',
        code: 'SUBSCRIPTION_ALREADY_ACTIVE',
        provider: decision.provider,
      }, { status: 409 })
    }
    if (decision.outcome !== 'claimed' || !decision.claimToken) {
      return NextResponse.json({
        error: 'Another purchase is already in progress.',
        code: 'PURCHASE_ALREADY_IN_PROGRESS',
        retry_after_seconds: decision.retryAfterSeconds,
      }, { status: 409 })
    }
    return NextResponse.json({
      claim_token: decision.claimToken,
      expires_at: decision.leaseExpiresAt,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[billing/purchase-claim] claim failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not start a purchase' }, { status: 503 })
  }
}

export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = pendingSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid pending purchase claim' }, { status: 400 })

  try {
    const { data, error } = await (createAdminClient() as any).rpc('mark_app_store_purchase_claim_pending', {
      p_user_id: auth.user.id,
      p_claim_token: parsed.data.claim_token,
    })
    if (error) throw new Error(error.message)
    if (data !== true) return NextResponse.json({ error: 'Purchase claim is no longer open' }, { status: 409 })
    return NextResponse.json({ pending: true })
  } catch (error) {
    console.error('[billing/purchase-claim] pending update failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not protect the pending purchase' }, { status: 503 })
  }
}
