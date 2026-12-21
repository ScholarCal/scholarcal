import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/** See the matching create route. No legacy payment can grant a plan. */
export async function POST() {
  return NextResponse.json({
    error: 'Crypto subscription verification is not available.',
    code: 'CRYPTO_CHECKOUT_DISABLED',
  }, { status: 410 })
}
