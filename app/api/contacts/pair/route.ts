import { NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const PAIRING_CODE_LENGTH = 8
const PAIRING_TTL_MINUTES = 15

/**
 * POST — generate a short-lived pairing code for the authenticated user.
 *
 * The code is stored in `contact_pairing_tokens` and expires after 15 minutes.
 * Anyone who redeems it (via the /pair/[code]/accept route) triggers a mutual
 * contact-connection request between the generator and the redeemer.
 *
 * This replaces the address-book-based contact flow with a privacy-safe
 * alternative that requires no NSContactsUsageDescription.
 */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { user } = auth

  const code = randomBytes(PAIRING_CODE_LENGTH)
    .toString('base64url')
    .slice(0, PAIRING_CODE_LENGTH)

  const expiresAt = new Date(Date.now() + PAIRING_TTL_MINUTES * 60 * 1000).toISOString()

  const admin = createAdminClient()
  const { error: insertError } = await (admin as any)
    .from('contact_pairing_tokens')
    .insert({
      code,
      user_id: user.id,
      expires_at: expiresAt,
    })

  if (insertError) {
    console.error('[contacts.pair] Failed to create pairing token:', insertError)
    return NextResponse.json(
      { error: 'Could not generate pairing code. Please try again.' },
      { status: 500 },
    )
  }

  return NextResponse.json({
    code,
    expires_at: expiresAt,
  })
}
