import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function POST() {
  return NextResponse.json({
    error: 'Cryptocurrency billing is unavailable',
    code: 'CRYPTO_CHECKOUT_DISABLED',
  }, { status: 410 })
}
