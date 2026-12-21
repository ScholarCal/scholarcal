import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { settleBillingPurchaseClaim } from '@/lib/billing/purchaseClaims'

const schema = z.object({
  session_id: z.string().min(8).max(255),
  claim_token: z.string().uuid(),
}).strict()

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid Checkout cancellation' }, { status: 400 })

  const db = createAdminClient() as any
  const { data: claim, error: claimError } = await db
    .from('billing_purchase_claims')
    .select('checkout_session_id,status')
    .eq('user_id', auth.user.id)
    .eq('provider', 'stripe')
    .eq('claim_token', parsed.data.claim_token)
    .maybeSingle()
  if (claimError) return NextResponse.json({ error: 'Could not verify Checkout ownership' }, { status: 503 })
  if (!claim || claim.checkout_session_id !== parsed.data.session_id) {
    return NextResponse.json({ error: 'Checkout claim not found' }, { status: 404 })
  }
  if (claim.status !== 'open') return NextResponse.json({ released: false, terminal: true })

  try {
    const key = process.env.STRIPE_SECRET_KEY
    if (!key) throw new Error('Stripe is not configured')
    const stripe = new Stripe(key)
    const session = await stripe.checkout.sessions.retrieve(parsed.data.session_id)
    if (session.status === 'open') await stripe.checkout.sessions.expire(session.id)
    if (session.status === 'complete') {
      return NextResponse.json({ released: false, completed: true }, { status: 409 })
    }
    await settleBillingPurchaseClaim({
      db,
      userId: auth.user.id,
      claimToken: parsed.data.claim_token,
      status: 'released',
      reason: 'checkout_cancelled',
    })
    return NextResponse.json({ released: true })
  } catch (error) {
    console.error('[billing/checkout/cancel] failed', { error: error instanceof Error ? error.message : String(error) })
    // Never release the DB lease while its Stripe session might remain payable.
    return NextResponse.json({ error: 'Could not safely cancel Checkout' }, { status: 503 })
  }
}
