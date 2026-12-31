import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { publicAddress, parseClient, authorization, matches, documentClient } from './client'
import { pkce } from './server'
import { resourceMetadata, challenge, issuer } from './config'
import { POST } from '@/app/api/oauth/[action]/route'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { validateApiKeyFromHeader } from '@/lib/auth/apiKey'
const rpc = vi.hoisted(() => vi.fn())
const single = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc,
    from: () => ({
      delete() {
        return this
      },
      eq() {
        return this
      },
      gt() {
        return this
      },
      select() {
        return this
      },
      single,
    }),
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: () => ({ data: { user: { id: 'owner' } } }) } }),
}))
beforeEach(() => {
  vi.stubEnv('MCP_OAUTH_ENABLED', 'true')
  rpc.mockReset()
  single.mockReset()
})
afterEach(() => vi.unstubAllEnvs())
const redirect = 'http://localhost:1234/cb'
const m = parseClient({ client_name: 'Test', redirect_uris: [redirect] })
const params = {
  client_id: 'app',
  redirect_uri: redirect,
  resource: issuer + '/api/mcp',
  state: 'state',
  response_type: 'code',
  code_challenge_method: 'S256',
  code_challenge: 'a'.repeat(43),
}
const post = (action: string, body: Record<string, string>, origin = issuer) =>
  POST(
    new Request(issuer + '/api/oauth/' + action, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams(body),
    }),
    { params: Promise.resolve({ action }) }
  )
it('gates discovery and challenges on the canonical host pair', async () => {
  const req = new Request('https://www.scholarcal.com/api/mcp')
  expect((await resourceMetadata(req).json()).resource).toBe(req.url)
  expect(challenge(req, true)).toContain('error="invalid_token"')
  vi.stubEnv('MCP_OAUTH_ENABLED', 'false')
  expect(resourceMetadata(req).status).toBe(404)
  expect((await post('token', {})).status).toBe(404)
})
it('matches exact callbacks except loopback ports', () => {
  expect(matches('http://localhost:9876/cb', [redirect])).toBe(true)
  for (const bad of [
    'http://localhost:1234/cb/',
    'http://127.0.0.1:1234/cb',
    'http://localhost.example/cb',
    redirect + '?x',
    redirect + '#',
  ])
    expect(matches(bad, [redirect])).toBe(false)
  expect(matches('https://example.org:443/cb', ['https://example.org/cb'])).toBe(false)
})
it('enforces S256, resource and scopes', () => {
  expect(pkce('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
  )
  expect(() => pkce('short')).toThrow()
  for (const bad of [
    { resource: 'https://example.org' },
    { code_challenge_method: 'plain' },
    { scope: '*' },
    { state: '' },
  ])
    expect(() => authorization(new URLSearchParams({ ...params, ...bad } as Record<string,string>), m)).toThrow()
  expect(
    authorization(new URLSearchParams({ ...params, scope: 'agent:read * offline_access' }), m).scopes
  ).toEqual(['agent:read'])
})
it('refuses private, mapped, link-local and loopback metadata destinations', async () => {
  for (const a of [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '169.254.169.254',
    '10.0.0.1',
    '192.168.1.1',
    '100.64.0.1',
    'fc00::1',
  ])
    expect(publicAddress(a)).toBe(false)
  for (const id of ['https://2130706433/client', 'http://localhost/', 'https://[::1]/'])
    await expect(documentClient(id)).rejects.toThrow()
})
it('rejects missing or foreign consent proof', async () => {
  expect((await post('consent', {}, 'https://other.example')).status).toBe(403)
  single.mockResolvedValue({ data: null })
  expect((await post('consent', { csrf: 'unknown' })).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
})
it('uses stored request and reduces a read-only approval before issuing a code', async () => {
  single.mockResolvedValue({ data: { payload: authorization(new URLSearchParams(params), m) } })
  rpc.mockResolvedValue({ data: true })
  const r = await post('consent', {
    csrf: 'fixture',
    readonly: 'on',
    decision: 'approve',
    redirect_uri: 'https://other.example',
  })
  expect(r.status).toBe(303)
  expect(r.headers.get('Location')).toContain(redirect + '?')
  expect(rpc.mock.calls[0][1].p.scopes).toEqual(['agent:read'])
})
it('blocks session-only and non-public routes before session lookup', async () => {
  for (const token of ['sc_at_fixture', 'sc_rt_fixture']) {
    const req = new Request(issuer + '/api/events', { headers: { authorization: 'Bearer ' + token } })
    expect(await authenticateRequest(req)).toBeNull()
    expect(await authenticateRequest(req, { apiKeyScope: 'agent:read' })).toBeNull()
  }
  expect(rpc).not.toHaveBeenCalled()
})
it('rechecks access on every request after disconnect', async () => {
  rpc
    .mockResolvedValueOnce({ data: { keyId: 'key', scopes: ['agent:read'] } })
    .mockResolvedValueOnce({ data: null })
  const validate = () => validateApiKeyFromHeader({ rpc } as any, 'Bearer sc_at_fixture')
  expect(await validate()).toMatchObject({ credential: 'oauth', keyId: 'key' })
  expect(await validate()).toBeNull()
})
it('returns slow_down on exhausted token buckets', async () => {
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false })
  const r = await post('token', { client_id: 'client' })
  expect(r.status).toBe(429)
  expect(await r.json()).toEqual({ error: 'slow_down' })
  expect(rpc.mock.calls.map((c) => c[1].maximum)).toEqual([600, 60])
})

it('returns opaque rotating credentials and only sends digests to storage', async () => {
  rpc
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ data: { scope: 'agent:read' } })
  const input = {
    grant_type: 'refresh_token',
    client_id: 'app',
    refresh_token: 'sc_rt_fixture',
    resource: params.resource,
  }
  const r = await post('token', input)
  expect(r.headers.get('cache-control')).toBe('no-store')
  const body = await r.json()
  expect(body.access_token).toMatch(/^sc_at_/)
  expect(body.refresh_token).toMatch(/^sc_rt_/)
  const stored = JSON.stringify(rpc.mock.calls)
  for (const raw of [body.access_token, body.refresh_token, input.refresh_token])
    expect(stored).not.toContain(raw)
})
it('returns invalid_grant after a replay or disconnect', async () => {
  rpc
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ data: null })
  const r = await post('token', {
    grant_type: 'refresh_token',
    client_id: 'app',
    refresh_token: 'sc_rt_fixture',
    resource: params.resource,
  })
  expect(await r.json()).toEqual({ error: 'invalid_grant' })
})
it('limits registration before writing any metadata', async () => {
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false })
  const response = await POST(
    new Request(issuer + '/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }),
    { params: Promise.resolve({ action: 'register' }) }
  )
  expect(response.status).toBe(429)
  expect(rpc.mock.calls.map((c) => c[1].maximum)).toEqual([20, 2000])
})
