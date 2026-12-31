import { creditsLive } from '@/lib/credits/live'
import { createClient } from '@/lib/supabase/server'
import { hashApiKey } from '@/lib/auth/apiKey'
import { parseClient, matches } from '@/lib/mcpOAuth/client'
import { accessSeconds, enabled, issuer, limit, origins, resources } from '@/lib/mcpOAuth/config'
import { allowed, client, db, fail, pkce, reply, rpc, secret, unique } from '@/lib/mcpOAuth/server'

export function OPTIONS() {
  return new Response(null, {
    status: enabled() ? 204 : 404,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  })
}
export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  if (!enabled()) return new Response(null, { status: 404 })
  const { action } = await params
  const ip = req.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() || 'local'
  const type = req.headers.get('content-type')?.split(';')[0]
  try {
    if (!['register', 'token', 'revoke', 'consent', 'settings'].includes(action))
      return new Response(null, { status: 404 })
    if (action === 'register') {
      if (!(await allowed('register:' + ip, 20, 3600)) || !(await allowed('global', 2000, 86400)))
        return fail('slow_down', 429)
      if (type !== 'application/json') return fail('invalid_request')
      const registration = await req.text()
      if (registration.length > 65536) return fail('invalid_client_metadata')
      const metadata = parseClient(JSON.parse(registration))
      const id = secret('sc_client_')
      await rpc('prune')
      const { error } = await db().from('oauth_clients').insert({ id, metadata })
      if (error) return fail('server_error', 500)
      return reply({ ...metadata, client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000) }, 201)
    }
    if (type !== 'application/x-www-form-urlencoded') return fail('invalid_request')
    const raw = await req.text()
    if (raw.length > 16384) return fail('invalid_request')
    const q = unique(new URLSearchParams(raw))
    if (action === 'consent' || action === 'settings')
      return sessionAction(req, q, action).catch(() => fail('server_error', 500))
    const id = q.get('client_id') || ''
    if (!(await allowed('token:' + ip, 600, 3600)) || !(await allowed('client:' + id, 60, 60)))
      return fail('slow_down', 429)
    if (!id || q.has('client_secret') || req.headers.has('authorization')) return fail('invalid_client', 401)
    if (action === 'revoke') {
      await rpc('exchange', { p: { kind: 'revoke', client: id, digest: hashApiKey(q.get('token') || '') } })
      return reply({})
    }
    const grant = q.get('grant_type'),
      resource = q.get('resource')
    if (grant !== 'authorization_code' && grant !== 'refresh_token') return fail('unsupported_grant_type')
    if (!resource || !resources.includes(resource)) return fail('invalid_target')
    const code = grant === 'authorization_code'
    const redirect = q.get('redirect_uri') || ''
    const challenge = code ? pkce(q.get('code_verifier') || '') : null
    if (code && !matches(redirect, (await client(id)).redirect_uris)) return fail('invalid_grant')
    const access_token = secret('sc_at_'),
      refresh_token = secret('sc_rt_')
    const result = await rpc('exchange', {
      p: {
        kind: code ? 'code' : 'refresh',
        client: id,
        resource,
        redirect,
        challenge,
        digest: hashApiKey(q.get(code ? 'code' : 'refresh_token') || ''),
        access: hashApiKey(access_token),
        refresh: hashApiKey(refresh_token),
        ttl: accessSeconds,
        ...(!code && q.has('scope')
          ? {
              scope: q
                .get('scope')!
                .split(' ')
                .filter((s) => s !== 'offline_access'),
            }
          : {}),
      },
    })
    if (!result || result.error) return fail(result?.error || 'invalid_grant')
    return reply({
      access_token,
      refresh_token,
      token_type: 'Bearer',
      expires_in: accessSeconds,
      scope: result.scope,
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : ''
    if (message === 'server_error') return fail(message, 500)
    return fail(
      action === 'register'
        ? 'invalid_client_metadata'
        : message === 'invalid_grant'
        ? 'invalid_grant'
        : 'invalid_request'
    )
  }
}

async function sessionAction(req: Request, q: URLSearchParams, action: string) {
  const origin = new URL(req.url).origin
  if (req.headers.has('authorization') || req.headers.get('origin') !== origin || !origins.includes(origin))
    return fail('forbidden', 403)
  const {
    data: { user },
  } = await (await createClient()).auth.getUser()
  if (!user) return fail('unauthorized', 401)
  const owner_id = user.id
  if (action === 'settings') {
    if (q.has('disconnect')) {
      await rpc('disconnect', { gid: q.get('disconnect'), owner_id, reason: 'owner' })
    } else {
      const key_id = q.get('key'),
        monthly_cap = Number(q.get('cap'))
      if (
        !creditsLive(owner_id) ||
        !Number.isInteger(monthly_cap) ||
        monthly_cap < 0 ||
        monthly_cap > 2147483647
      )
        return fail('invalid_request')
      const { data } = await db()
        .from('api_keys')
        .select('id')
        .eq('user_id', owner_id)
        .eq('id', key_id)
        .is('revoked_at', null)
        .single()
      if (!data) return fail('forbidden', 403)
      const { error } = await db()
        .from('credit_agent_policies')
        .update({ monthly_cap, allow_writes: q.has('writes') })
        .eq('key_id', key_id)
        .select('key_id')
        .single()
      if (error) return fail('server_error', 500)
    }
    return reply({ ok: true })
  }
  const { data } = await db()
    .from('oauth_consent')
    .delete()
    .eq('digest', hashApiKey(q.get('csrf') || ''))
    .eq('owner_id', owner_id)
    .gt('expires_at', new Date().toISOString())
    .select('payload')
    .single()
  if (!data) return fail('invalid_request', 403)
  const p = data.payload
  const url = new URL(p.redirect)
  url.searchParams.set('state', p.state)
  url.searchParams.set('iss', issuer)
  if (q.get('decision') === 'approve') {
    if (q.has('readonly')) p.scopes = p.scopes.filter((s: string) => s === 'agent:read')
    if (!p.scopes.length) return fail('invalid_scope')
    const code = secret()
    if (
      !(await rpc('approve', {
        owner_id,
        p: { ...p, code: hashApiKey(code), backing: hashApiKey(secret()) },
        live: creditsLive(owner_id),
        maximum: limit,
      }))
    )
      return fail('slow_down', 429)
    url.searchParams.set('code', code)
  } else url.searchParams.set('error', 'access_denied')
  return new Response(null, {
    status: 303,
    headers: { Location: url.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}
