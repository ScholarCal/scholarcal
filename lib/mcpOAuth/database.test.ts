// Opt in only with a disposable PostgREST fixture. See docs/mcp-oauth-launch.md.
import { afterEach, expect, it, vi } from 'vitest'
import React from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { issuer } from './config'
import { pkce, secret } from './server'
import Authorize from '@/app/oauth/authorize/page'
import { POST } from '@/app/api/oauth/[action]/route'
import { POST as mcp } from '@/app/api/mcp/route'
import * as calendars from '@/app/api/public/v1/calendars/route'

const other = '00000000-0000-4000-8000-000000000002'
const owner = '00000000-0000-4000-8000-000000000001'
let session = owner
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: () => ({ data: { user: { id: session } } }) } }),
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  session = owner
})

const local = 'http://127.0.0.1:54936'
const resource = issuer + '/api/mcp'
const redirect_uri = 'http://127.0.0.1:43210/callback'
function post(action: string, fields: Record<string, string>) {
  return POST(
    new Request(issuer + '/api/oauth/' + action, {
      method: 'POST',
      headers: { origin: issuer },
      body: new URLSearchParams(fields),
    }),
    { params: Promise.resolve({ action }) }
  )
}

function tool(token: string, name = 'list_calendars', args = {}) {
  return mcp(
    new Request(resource, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    })
  )
}

it.runIf(process.env.MCP_DISPOSABLE_DB === '1')(
  'exercises OAuth and calendar tools through PostgREST',
  async () => {
    vi.stubGlobal('React', React)
    vi.stubEnv('MCP_OAUTH_ENABLED', 'true')
    vi.stubEnv('CREDITS_LIVE', 'true')
    vi.stubEnv('CREDITS_LIVE_USER_IDS', [owner, other].join(','))
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', local)
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fixture')
    vi.stubEnv('NEXT_PUBLIC_APP_URL', local)
    const wire = globalThis.fetch
    // Dispatch internal HTTP to the real route. Standalone PostgREST has no
    // Supabase gateway, so remove its prefix and use the fixture's default role.
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      const url = new URL(request.url)
      if (url.origin !== local) throw Error('Unexpected external request')
      if (url.pathname === '/api/public/v1/calendars')
        return request.method === 'GET' ? calendars.GET(request) : calendars.POST(request)
      if (!url.pathname.startsWith('/rest/v1/')) throw Error('Unexpected path')
      url.pathname = url.pathname.slice('/rest/v1'.length)
      request.headers.delete('authorization')
      return wire(new Request(url, request), { redirect: 'error' })
    })
    const db = createAdminClient() as any
    const registration = await POST(
      new Request(issuer + '/api/oauth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_name: 'Fixture', redirect_uris: [redirect_uri] }),
      }),
      { params: Promise.resolve({ action: 'register' }) }
    )
    expect(registration.status).toBe(201)
    const { client_id } = await registration.json()
    const refresh = (refresh_token: string) =>
      post('token', { client_id, resource, grant_type: 'refresh_token', refresh_token })

    async function connect(readonly = false, account = owner) {
      const code_verifier = secret()
      const page = await Authorize({
        searchParams: Promise.resolve({
          client_id,
          resource,
          redirect_uri,
          response_type: 'code',
          state: 'fixture',
          code_challenge_method: 'S256',
          code_challenge: pkce(code_verifier),
        }),
      })
      const csrf = page.props.csrf
      expect(Boolean(csrf)).toBe(true)
      session = account === owner ? other : owner
      expect((await post('consent', { csrf, decision: 'approve' })).status).toBe(403)
      session = account
      const response = await post('consent', {
        csrf,
        decision: 'approve',
        ...(readonly ? { readonly: 'on' } : {}),
      })
      expect(response.status).toBe(303)
      const code = new URL(response.headers.get('location')!).searchParams.get('code')!
      const exchange = await post('token', {
        client_id,
        resource,
        redirect_uri,
        code_verifier,
        code,
        grant_type: 'authorization_code',
      })
      expect(exchange.status).toBe(200)
      return exchange.json()
    }

    const first = await connect()
    const privateName = 'Other-' + secret().slice(0, 8)
    session = other
    const second = await connect(false, other)
    const created = await (await tool(second.access_token, 'create_calendar', { name: privateName })).json()
    expect(created.result.isError).toBeFalsy()
    expect(JSON.stringify((await (await tool(second.access_token)).json()).result.content)).toContain(
      privateName
    )
    session = owner
    const list = await (await tool(first.access_token)).json()
    expect(list.result.isError).toBeFalsy()
    expect(JSON.stringify(list.result.content)).toContain('Personal')
    expect(JSON.stringify(list.result.content)).not.toContain(privateName)
    const rotated = await refresh(first.refresh_token)
    expect(rotated.status).toBe(200)
    const next = await rotated.json()
    expect((await refresh(first.refresh_token)).status).toBe(400)
    expect((await tool(next.access_token)).status).toBe(401)

    const read = await connect(true)
    expect(read.scope).toBe('agent:read')
    const denied = await (await tool(read.access_token, 'create_calendar', { name: 'Denied' })).json()
    expect(denied.result.isError).toBe(true)
    expect(JSON.stringify(denied.result.content)).toContain('agent:write')
    const { data: grant, error } = await db
      .from('oauth_grants')
      .select('id,key_id')
      .eq('client_id', client_id)
      .eq('user_id', owner)
      .single()
    expect(error).toBeNull()
    const disconnect = () => post('settings', { disconnect: grant.id })
    session = other
    expect((await post('settings', { key: grant.key_id, cap: '1' })).status).toBe(403)
    expect((await disconnect()).status).toBe(200)
    expect((await tool(read.access_token)).status).toBe(200)
    session = owner
    expect((await disconnect()).status).toBe(200)
    expect((await tool(read.access_token)).status).toBe(401)
    expect((await refresh(read.refresh_token)).status).toBe(400)

    const expired = await connect()
    const expiry = await db
      .from('oauth_tokens')
      .update({ expires_at: '2000-01-01T00:00:00Z' })
      .eq('grant_id', grant.id)
    expect(expiry.error).toBeNull()
    expect((await tool(expired.access_token)).status).toBe(401)
    expect((await refresh(expired.refresh_token)).status).toBe(400)

    const race = await connect()
    const pair = await Promise.all([refresh(race.refresh_token), refresh(race.refresh_token)])
    expect(pair.map((r) => r.status).sort()).toEqual([200, 400])
    const winner = await pair.find((r) => r.ok)!.json()
    expect((await pair.find((r) => !r.ok)!.json()).error).toBe('invalid_grant')
    expect((await tool(winner.access_token)).status).toBe(401)
    expect((await refresh(winner.refresh_token)).status).toBe(400)

    const last = await connect()
    const [rotation, removal] = await Promise.all([refresh(last.refresh_token), disconnect()])
    expect(removal.status).toBe(200)
    expect([200, 400]).toContain(rotation.status)
    if (rotation.ok) {
      const issued = await rotation.json()
      expect((await tool(issued.access_token)).status).toBe(401)
      expect((await refresh(issued.refresh_token)).status).toBe(400)
    }
    expect((await tool(last.access_token)).status).toBe(401)
    expect((await refresh(last.refresh_token)).status).toBe(400)
    expect((await tool(second.access_token)).status).toBe(200)
  },
  90000
)
