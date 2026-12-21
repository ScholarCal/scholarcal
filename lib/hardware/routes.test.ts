import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { GET as list, POST as register } from '@/app/api/public/v1/hardware/devices/route'
import { DELETE as revoke } from '@/app/api/public/v1/hardware/devices/[id]/route'
import { POST as send } from '@/app/api/public/v1/hardware/devices/[id]/commands/route'
import { GET as status } from '@/app/api/public/v1/hardware/commands/[id]/route'
import { POST as attach } from '@/app/api/public/v1/hardware/event-actions/route'
import { DELETE as detach } from '@/app/api/public/v1/hardware/event-actions/[id]/route'
import { POST as claim } from '@/app/api/hardware/v1/claim/route'
import { GET as poll } from '@/app/api/hardware/v1/poll/route'
import { POST as result } from '@/app/api/hardware/v1/commands/[id]/result/route'

const { key, session, fetchDb } = vi.hoisted(() => ({ key: vi.fn(), session: vi.fn(), fetchDb: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: session }))
vi.mock('@/lib/auth/apiKey', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/auth/apiKey')>(), validateApiKeyFromHeader: key,
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => createClient(
  'https://db.invalid', 'test', { global: { fetch: fetchDb } },
) }))

const id = '0f141a91-8596-4f1d-a2a7-05400466a689'
const ctx = { params: Promise.resolve({ id }) }
const token = 'board-secret'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const request = (body?: unknown, auth = 'sc-test') => new Request('https://test.invalid', {
  method: body ? 'POST' : 'GET',
  headers: { ...(auth ? { authorization: 'Bearer ' + auth } : {}), 'x-forwarded-for': '192.0.2.1' },
  body: body ? JSON.stringify(body) : undefined,
})
const reply = (data: unknown) => fetchDb.mockImplementationOnce(async () => Response.json(data))
const body = () => JSON.parse(fetchDb.mock.calls.at(-1)![1].body)
const url = () => new URL(fetchDb.mock.calls.at(-1)![0])
const command = { action: 'light.set', params: { on: true }, idempotency_key: 'retry' }
const binding = { action: command.action, params: command.params, event_id: id, device_id: id }

beforeEach(() => {
  vi.resetAllMocks()
  key.mockResolvedValue({ userId: 'owner', scopes: ['agent:read', 'agent:write'] })
})

describe('HWD-001..004,008 owner HTTP boundary', () => {
  it('requires the correct scope on every route before service-role access', async () => {
    expect((await list(request(undefined, ''))).status).toBe(401)
    key.mockResolvedValue({ userId: 'owner', scopes: ['agent:read'] })
    for (const call of [register, revoke, send, attach, detach]) {
      expect((await call(request(command), ctx)).status).toBe(403)
    }
    key.mockResolvedValue({ userId: 'owner', scopes: ['agent:write'] })
    for (const call of [list, status]) expect((await call(request(), ctx)).status).toBe(403)
    expect(fetchDb).not.toHaveBeenCalled()
  })

  it('registers with a one-time code and projects only safe device columns', async () => {
    for (const capabilities of [[], ['camera'], ['speaker', 'speaker']]) {
      expect((await register(request({ name: 'Desk', capabilities }))).status).toBe(400)
    }
    reply({ id })
    const before = Date.now()
    const response = await register(request({ name: 'Desk', capabilities: ['light'], user_id: 'other' }))
    const json = await response.json()
    expect(json.device.id).toBe(id)
    expect(json.pairing_code).toMatch(/^[A-Z0-9]{8}$/)
    expect(body()).toMatchObject({ user_id: 'owner', pairing_code_hash: hash(json.pairing_code) })
    expect(Date.parse(body().pairing_expires_at)).toBeGreaterThanOrEqual(before + 900000)
    expect(Date.parse(body().pairing_expires_at)).toBeLessThanOrEqual(Date.now() + 900000)
    expect(JSON.stringify(body())).not.toContain(json.pairing_code)
    expect(response.headers.get('cache-control')).toContain('no-store')
    reply([1000, 59000, 61000].map(ms => ({ id, last_seen_at: new Date(Date.now() - ms) })))
    const { devices } = await (await list(request())).json()
    expect(devices.map(d => d.online)).toEqual([true, true, false])
    expect(url().searchParams.get('user_id')).toBe('eq.owner')
    expect(url().searchParams.get('revoked_at')).toBe('is.null')
    expect(url().searchParams.get('select')).toMatch(/capabilities.*last_state/)
    expect(url().searchParams.get('select')).not.toMatch(/hash|\*/)
  })

  it('derives source and owner from verified credentials, including sessions', async () => {
    for (const [credential, source] of [['sc-test', 'connected_agent'], ['', 'app']]) {
      session.mockResolvedValue({ user: { id: 'owner' }, authMode: 'cookie' })
      reply({ command: { id } })
      expect(await (await send(request({ ...command, source: 'calendar', user_id: 'other' }, credential), ctx)).json())
        .toEqual({ command: { id } })
      expect(body()).toMatchObject({ p_user_id: 'owner', p_source: source, p_device_id: id, p_key: 'retry' })
    }
    reply({ id, status: 'done', result: { state: { on: true } } })
    expect((await (await status(request(), ctx)).json()).command.result.state.on).toBe(true)
    expect(url().searchParams.get('user_id')).toBe('eq.owner')
    expect(url().searchParams.get('id')).toBe('eq.' + id)
    for (const remove of [revoke, detach]) {
      reply({ id })
      expect((await remove(request(), ctx)).ok).toBe(true)
      expect(url().searchParams.get('user_id')).toBe('eq.owner')
      expect(url().searchParams.get('id')).toBe('eq.' + id)
    }
  })

  it('validates schedule and attachment boundaries and translates database errors', async () => {
    for (const input of [{ ...command, run_at: 'yesterday' }, { ...command, idempotency_key: '' }]) {
      expect((await send(request(input), ctx)).status).toBe(400)
    }
    for (const offset_minutes of [-1441, 1441, 1.5]) {
      expect((await attach(request({ ...binding, offset_minutes }))).status).toBe(400)
    }
    for (const offset_minutes of [undefined, -1440, 1440]) {
      reply({ event_action: { id } })
      expect((await attach(request({ ...binding, offset_minutes }))).ok).toBe(true)
      expect(body()).toMatchObject({ p_event_id: id, p_user_id: 'owner', p_offset: offset_minutes ?? 0 })
    }
    for (const [code, expected] of [['CAPABILITY_MISSING', 409], ['RATE_LIMITED', 429], ['NOT_FOUND', 404]]) {
      reply({ code })
      expect((await send(request(command), ctx)).status).toBe(expected)
    }
  })
})

describe('HWD-005 strict action validation', () => {
  it.each([
    ['light.set', { on: false, brightness: 0, color: '#aBcDEF' }, [{ on: 1 }, { brightness: -1 }, { brightness: 256 }, { color: 'red' }]],
    ['light.set', { on: true, brightness: 255 }, [{ brightness: 0.5 }]],
    ['light.blink', { times: 1, interval_ms: 2000 }, [{ times: 0 }, { interval_ms: 2001 }]],
    ['light.blink', { times: 20, interval_ms: 100 }, [{ times: 21 }, { interval_ms: 99 }]],
    ['speaker.tone', { freq_hz: 50, duration_ms: 5000 }, [{ freq_hz: 49 }, { duration_ms: 5001 }]],
    ['speaker.tone', { freq_hz: 8000, duration_ms: 20 }, [{ freq_hz: 8001 }, { duration_ms: 19 }]],
    ...['reminder', 'success', 'alert'].map(pattern => ['speaker.chime', { pattern }, [{ pattern: 'other' }]] as const),
  ] as const)('checks %s params %j', async (action, params, invalid) => {
    for (const patch of [...invalid, { unknown: true }]) {
      const input = { action, params: { ...params, ...patch } }
      expect((await send(request({ ...command, ...input }), ctx)).status).toBe(400)
      expect((await attach(request({ ...binding, ...input }))).status).toBe(400)
    }
    expect(fetchDb).not.toHaveBeenCalled()
    reply({ command: { id } })
    expect((await send(request({ ...command, action, params }), ctx)).ok).toBe(true)
  })
  it('rejects unknown actions', async () => {
    const res = await send(request({ ...command, action: 'speaker.say' }), ctx)
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('UNSUPPORTED_ACTION')
  })
})

describe('HWD-003,006,007 board protocol', () => {
  it('only sends digests to the claim RPC and reveals the token once', async () => {
    const input = { pairing_code: 'ABCD1234', hardware_id: 'abc', firmware: '0.1', capabilities: ['light'] }
    reply({ device_id: id })
    const json = await (await claim(request(input, ''))).json()
    expect(json).toEqual({ device_id: id, device_token: expect.any(String) })
    expect(body()).toMatchObject({ p_code: hash(input.pairing_code), p_token: hash(json.device_token), p_ip: hash('192.0.2.1') })
    expect(JSON.stringify(body())).not.toContain(json.device_token)
    reply({ code: 'RATE_LIMITED' })
    expect((await claim(request(input, ''))).status).toBe(429)
  })

  it('restricts polling and results to the bearer and handles throttling', async () => {
    expect((await poll(request(undefined, ''))).status).toBe(401)
    const payload = { commands: [{ id, action: command.action, params: command.params }], server_time: new Date().toISOString(), poll_after_ms: 3000 }
    reply(payload)
    expect(await (await poll(request(undefined, token))).json()).toEqual(payload)
    expect(body()).toEqual({ p_token: hash(token) })
    reply({ code: 'RATE_LIMITED' })
    const res = await poll(request(undefined, token))
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('1')
    expect((await result(request({ status: 'queued' }, token), ctx)).status).toBe(400)
    const input = { status: 'failed', error: 'busy', state: { on: false } }
    reply({ ok: true })
    expect((await result(request(input, token), ctx)).ok).toBe(true)
    expect(body()).toEqual({ p_token: hash(token), p_id: id, p_result: input })
  })
})

describe('HWD-001,009 remote MCP → owner route', () => {
  it('preserves the key and enforces the mutation scope in the HTTP tool path', async () => {
    const { POST: mcp } = await import('@/app/api/mcp/route')
    const forward = vi.fn(async (url: URL, init: RequestInit) => {
      expect(url.pathname).toBe('/api/public/v1/hardware/devices/' + id + '/commands')
      const req = new Request(url, init)
      expect(req.headers.get('authorization')).toBe('Bearer sc-test')
      return send(req, ctx)
    })
    vi.stubGlobal('fetch', forward)
    try {
      const invoke = async () => {
        const response = await mcp(new Request('http://localhost:3001/api/mcp', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer sc-test', 'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0', id: 1, method: 'tools/call',
            params: { name: 'send_hardware_command', arguments: { ...command, device_id: id } },
          }),
        }))
        return (await response.json()).result
      }
      key.mockResolvedValue({ userId: 'owner', scopes: ['agent:read'] })
      expect(await invoke()).toMatchObject({ isError: true, structuredContent: { status: 403 } })
      expect(fetchDb).not.toHaveBeenCalled()
      key.mockResolvedValue({ userId: 'owner', scopes: ['agent:write'] })
      reply({ command: { id, status: 'queued' } })
      expect(await invoke()).toMatchObject({ structuredContent: { command: { id, status: 'queued' } } })
      expect(body()).toMatchObject({ p_source: 'connected_agent', p_device_id: id, p_user_id: 'owner' })
      expect(forward).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
