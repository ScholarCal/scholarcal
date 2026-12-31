import { enabled } from '@/lib/mcpOAuth/config'
import { db } from '@/lib/mcpOAuth/server'
import { creditsLive } from '@/lib/credits/live'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { generateApiKey } from '@/lib/auth/apiKey'

export const dynamic = 'force-dynamic'

/**
 * POST — Create a new API key. Returns plaintext key ONCE.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => ({}))
  const label = typeof body.label === 'string' ? body.label.slice(0, 100) : 'default'
  const scopes = Array.isArray(body.scopes)
    ? body.scopes.filter((s: unknown) => typeof s === 'string')
    : ['agent:read', 'agent:write']
  const expiresAt = typeof body.expires_at === 'string' ? body.expires_at : null

  const { key, keyHash, keyPrefix } = generateApiKey()

  const payload = {
    user_id: user.id,
    key_hash: keyHash,
    key_prefix: keyPrefix,
    label,
    scopes,
    expires_at: expiresAt,
  }
  const { data, error } =
    enabled() && creditsLive(user.id)
      ? await db().rpc('mcp_key', { payload, live: true })
      : await (supabase as any)
          .from('api_keys')
          .insert(payload)
          .select('id, key_prefix, label, scopes, expires_at, created_at')
          .single()

  if (error) {
    return NextResponse.json({ error: error.message, code: 'INSERT_FAILED' }, { status: 500 })
  }

  return NextResponse.json(
    {
      ...data,
      key, // plaintext — shown ONCE
    },
    { status: 201, headers: { 'Cache-Control': 'private, no-store' } }
  )
}

/**
 * GET — List user's API keys (masked, no plaintext).
 */
export async function GET(request?: Request) {
  const supabase = await createClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const { data, error } = await (supabase as any)
    .from('api_keys')
    .select('id, key_prefix, label, scopes, last_used_at, expires_at, revoked_at, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    return NextResponse.json({ error: error.message, code: 'QUERY_FAILED' }, { status: 500 })
  }

  if (enabled() && !request?.headers.has('authorization')) {
    const admin = db()
    const grants = await admin
      .from('oauth_grants')
      .select('id,key_id,client_name,redirect_host,scopes,created_at,last_used_at')
      .eq('user_id', user.id)
      .is('revoked_at', null)
    if (grants.error) return NextResponse.json({ error: 'Could not load apps' }, { status: 500 })
    const ids = [
      ...(data ?? []).filter((k) => !k.revoked_at).map((k) => k.id),
      ...grants.data.map((g) => g.key_id),
    ]
    const policies =
      creditsLive(user.id) && ids.length
        ? await admin
            .from('credit_agent_policies')
            .select('key_id,allow_writes,monthly_cap')
            .in('key_id', ids)
        : { data: [] }
    if (policies.error) return NextResponse.json({ error: 'Could not load limits' }, { status: 500 })
    return NextResponse.json(
      { keys: data ?? [], connections: { grants: grants.data, policies: policies.data } },
      { headers: { 'Cache-Control': 'private, no-store' } }
    )
  }
  return NextResponse.json({ keys: data ?? [] })
}
