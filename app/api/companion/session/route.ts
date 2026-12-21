import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canUseDesktopCompanion } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { HANDOFF_TTL_MS, hashHandoffValue, sameDigest } from '@/lib/companion/handoff'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'no-store' }

const PKCE_VALUE = /^[A-Za-z0-9_-]{43,128}$/
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/

/**
 * Only the Electron main processes can send this request.
 *
 * `Sec-` request headers are forbidden to page scripts: browsers silently drop
 * them from fetch/XHR, including in the desktop app's own renderer. A script
 * injected into a ScholarCal page therefore cannot mint or redeem a handoff
 * code even though it runs on the same origin with the user's cookies.
 */
function fromDesktopShell(request: Request) {
  return request.headers.get('origin') === new URL(request.url).origin &&
    request.headers.get('sec-scholarcal-companion') === '1'
}

// The desktop main process asks for a code bound to the companion's PKCE
// challenge. The code is useless without the verifier, which never leaves the
// companion process until redemption.
export async function POST(request: Request) {
  if (!fromDesktopShell(request)) return new Response(null, { status: 403 })
  const body = await request.json().catch(() => null) as { challenge?: unknown } | null
  if (typeof body?.challenge !== 'string' || !CHALLENGE.test(body.challenge)) {
    return new Response(null, { status: 400 })
  }
  const auth = await authenticateRequest(request)
  if (!auth || auth.authMode !== 'cookie') return new Response(null, { status: 401 })
  const { user } = auth
  if (!user.email || !user.email_confirmed_at || !canUseDesktopCompanion(await resolveFreshBillingTier(user.id))) {
    return new Response(null, { status: 403 })
  }
  const code = randomBytes(32).toString('base64url')
  const now = Date.now()
  const db = createAdminClient() as any
  // Expired rows are never redeemable; prune them opportunistically.
  await db.from('companion_handoff_codes').delete().lt('expires_at', new Date(now - HANDOFF_TTL_MS).toISOString())
  const { error } = await db.from('companion_handoff_codes').insert({
    user_id: user.id,
    code_hash: hashHandoffValue(code),
    challenge: body.challenge,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + HANDOFF_TTL_MS).toISOString(),
  })
  if (error) return new Response(null, { status: 503 })
  return NextResponse.json({ code, userId: user.id }, { headers })
}

// The companion redeems the code once with its verifier; the session is then
// created on the server and only its cookies are returned to the companion.
export async function PUT(request: Request) {
  if (!fromDesktopShell(request)) return new Response(null, { status: 403 })
  const body = await request.json().catch(() => null) as { code?: unknown; verifier?: unknown } | null
  if (typeof body?.code !== 'string' || !PKCE_VALUE.test(body.code) ||
      typeof body.verifier !== 'string' || !PKCE_VALUE.test(body.verifier)) {
    return new Response(null, { status: 400 })
  }
  const admin = createAdminClient() as any
  const now = new Date().toISOString()
  // Consume first: a wrong verifier still burns the code, so it cannot be guessed.
  const { data: claim, error } = await admin.from('companion_handoff_codes')
    .update({ consumed_at: now })
    .eq('code_hash', hashHandoffValue(body.code))
    .is('consumed_at', null)
    .gt('expires_at', now)
    .select('user_id, challenge')
    .maybeSingle()
  if (error) return new Response(null, { status: 503 })
  if (!claim || !sameDigest(hashHandoffValue(body.verifier), claim.challenge)) {
    return new Response(null, { status: 401, headers })
  }
  if (!canUseDesktopCompanion(await resolveFreshBillingTier(claim.user_id))) return new Response(null, { status: 403, headers })
  const { data: owner } = await admin.auth.admin.getUserById(claim.user_id)
  const email = owner?.user?.email
  if (!email) return new Response(null, { status: 401, headers })
  // Supabase has no admin "create session" call, so the session is minted from
  // a magic-link token that never leaves this function. Generating it does
  // replace any magic link emailed to the user earlier (documented in SEC-010).
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (link.error || link.data?.user?.id !== claim.user_id || !link.data.properties?.hashed_token) {
    return new Response(null, { status: 503, headers })
  }
  const client = await createClient()
  const { error: verifyError } = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data.properties.hashed_token })
  return new Response(null, { status: verifyError ? 401 : 204, headers })
}
