import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { findOrCreateWalletUser } from '@/lib/auth/walletAccounts'
import { challenge, validProof } from '@/lib/auth/walletChallenge'
import type { SupabaseClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'
const json = NextResponse.json
const denied = () => json({ error: 'Wallet request expired or invalid. Start again.' }, { status: 401 })
const currentUser = async () => (await (await createClient()).auth.getUser()).data.user
const cookie = 'scholarcal_wallet'
const uuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s)
// WAL-003: the packaged iPhone app (WKWebView origin) signs in with a native wallet app. It has
// no cookie jar here, so it holds the browser secret itself and sends it back with `finish`.
const NATIVE_APP_ORIGINS = new Set(['capacitor://localhost'])
const nativeApp = (request: Request) => NATIVE_APP_ORIGINS.has(request.headers.get('origin') ?? '')
const cors = (request: Request, response: Response) => {
  if (!nativeApp(request)) return response
  response.headers.set('Access-Control-Allow-Origin', request.headers.get('origin')!)
  response.headers.set('Vary', 'Origin')
  return response
}

export async function OPTIONS(request: Request) {
  if (!nativeApp(request)) return new Response(null, { status: 204 })
  return cors(
    request,
    new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
      },
    })
  )
}

export async function GET() {
  const user = await currentUser()
  if (!user) return denied()
  const db: SupabaseClient = createAdminClient()
  const { data, error } = await db
    .from('wallet_accounts')
    .select('id,chain,wallet_address')
    .eq('user_id', user.id)
  return error ? denied() : json({ wallets: data })
}

export async function POST(request: Request) {
  return cors(request, await handle(request))
}

async function handle(request: Request) {
  try {
    const origin = new URL(request.url).origin
    const app = nativeApp(request)
    if (
      (!app && request.headers.get('origin') !== origin) ||
      ![
        'https://scholarcal.com',
        'https://www.scholarcal.com',
        process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, ''),
      ].includes(origin)
    )
      return denied()
    const b = await request.json()
    const db: SupabaseClient = createAdminClient()
    const jar = await cookies()
    const now = new Date().toISOString()
    // The app has no web session here: it may only start, sign and finish a sign-in.
    if (app && (b.action === 'unlink' || (b.link !== undefined && b.link !== false))) return denied()
    if (b.action === 'unlink') {
      const user = await currentUser()
      if (!user || !uuid(b.id)) return denied()
      const { data, error } = await db.rpc('unlink_wallet', { p_user: user.id, p_wallet: b.id })
      return data && !error
        ? json({ ok: true })
        : json({ error: 'Cannot remove this wallet. Keep at least one sign-in method.' }, { status: 409 })
    }
    if (b.action === 'begin') {
      if (!['ethereum', 'solana'].includes(b.chain) || typeof b.link !== 'boolean') return denied()
      const owner = b.link ? (await currentUser())?.id : null
      if (b.link && !owner) return denied()
      const browser_secret = crypto.randomUUID()
      await db.from('wallet_challenges').delete().lt('expires', now)
      const { data, error } = await db
        .from('wallet_challenges')
        .insert({
          browser_secret,
          origin,
          owner,
          chain: b.chain,
          expires: new Date(Date.now() + 300000).toISOString(),
        })
        .select('id')
        .single()
      if (error || !data) return denied()
      jar.set(cookie, browser_secret, {
        httpOnly: true,
        sameSite: 'strict',
        path: '/api/auth/crypto',
        secure: origin.startsWith('https:'),
        maxAge: 300,
      })
      return json(app ? { ticket: data.id, secret: browser_secret } : { ticket: data.id })
    }
    if (!uuid(b.ticket)) return denied()
    const active = (q: any) =>
      q.eq('id', b.ticket).eq('origin', origin).gt('expires', new Date().toISOString())
    if (b.action === 'finish') {
      const secret = app ? b.secret : jar.get(cookie)?.value
      if (!uuid(secret) || !uuid(b.receipt)) return denied()
      // DELETE RETURNING is the only path to an account write or a session.
      const { data: row } = await active(db.from('wallet_challenges').delete())
        .eq('browser_secret', secret)
        .eq('receipt', b.receipt)
        .select('owner,proof')
        .maybeSingle()
      if (!row?.proof) return denied()
      const { chain, address } = row.proof
      if (row.owner) {
        if ((await currentUser())?.id !== row.owner) return denied()
        const { error } = await db
          .from('wallet_accounts')
          .insert({ user_id: row.owner, chain, wallet_address: address })
        return error
          ? json({ error: 'Cannot link this wallet. It may already be linked.' }, { status: 409 })
          : json({ ok: true })
      }
      const { userId } = await findOrCreateWalletUser(db, { walletAddress: address, chain })
      const {
        data: { user },
      } = await db.auth.admin.getUserById(userId)
      if (!user?.email || !user.email_confirmed_at) return denied()
      // generateLink sends no email. Check identity again before releasing a token.
      const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email: user.email })
      if (error || data.user.id !== userId || !data.properties.hashed_token) return denied()
      const { data: linked } = await db
        .from('wallet_accounts')
        .select('user_id')
        .eq('chain', chain)
        .eq('wallet_address', address)
        .maybeSingle()
      if (linked?.user_id !== userId) return denied()
      return json({ token_hash: data.properties.hashed_token })
    }
    const { data: row } = await active(db.from('wallet_challenges').select('chain,owner,proof'))
      .is('receipt', null)
      .maybeSingle()
    if (!row) return denied()
    if (b.action === 'challenge' && !row.proof) {
      if (typeof b.address !== 'string' || b.address.length > 64) return denied()
      const proof = challenge(origin, row.chain, b.address, row.owner, b.chainId)
      const { data } = await active(db.from('wallet_challenges').update({ proof }))
        .is('proof', null)
        .select('id')
        .maybeSingle()
      return data ? json({ message: proof.message }) : denied()
    }
    if (b.action === 'verify' && row.proof && (await validProof(row.proof, origin, b.message, b.signature))) {
      const receipt = crypto.randomUUID()
      const { data } = await active(db.from('wallet_challenges').update({ receipt }))
        .is('receipt', null)
        .select('id')
        .maybeSingle()
      if (data) return json({ receipt })
    }
    return denied()
  } catch {
    return denied()
  }
}
