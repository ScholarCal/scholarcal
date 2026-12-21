import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Legacy crypto checkout is intentionally disabled for the subscription
 * launch. It did not provide recurring billing and cannot represent the same
 * monthly entitlement contract as Stripe or StoreKit.
 */
export async function POST() {
  return NextResponse.json({
    error: 'Crypto subscription checkout is not available.',
    code: 'CRYPTO_CHECKOUT_DISABLED',
  }, { status: 410 })
}
