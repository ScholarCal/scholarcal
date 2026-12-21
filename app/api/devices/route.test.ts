import { createRequire } from 'node:module'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDeviceRegistry } from '@/lib/devices/memoryDeviceStores'

const state = vi.hoisted(() => ({ env: null as any, auth: null as any, user: null as any }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }) }))
vi.mock('@/lib/auth/apiKey', async (original) => ({ ...(await original<typeof import('@/lib/auth/apiKey')>()), validateApiKeyFromHeader: async () => ({ userId: 'owner-1', keyId: 'other', scopes: ['agent:read'] }) }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: async () => state.auth }))
vi.mock('@/lib/devices/supabaseDeviceStores', () => ({ createDeviceRegistry: () => state.env.registry }))

import { GET, POST } from './route'
import { GET as listDevices } from '../public/v1/devices/route'
import { POST as mintCode } from './enrollment-codes/route'
import { POST as heartbeat } from './heartbeat/route'
import { POST as mcpKey } from './mcp-key/route'
import { DELETE, PATCH } from './[id]/route'

const load = createRequire(import.meta.url)
const { generateDeviceKeypair, signRequest } = load('../../../companion/device.js')
const ORIGIN = 'https://scholarcal.com'

function signedPost(path: string, payload: unknown, keypair: any, deviceId?: string) {
  const body = JSON.stringify(payload)
  return new Request(ORIGIN + path, { method: 'POST', body, headers: { 'Content-Type': 'application/json', ...signRequest({ keypair, method: 'POST', url: ORIGIN + path, body, deviceId }) } })
}
const desktop = (headers: Record<string, string> = { origin: ORIGIN, 'sec-scholarcal-companion': '1' }) =>
  new Request(ORIGIN + '/api/devices/enrollment-codes', { method: 'POST', headers, body: '{}' })

beforeEach(() => {
  state.env = memoryDeviceRegistry()
  state.auth = { authMode: 'cookie', user: { id: 'owner-1' } }
  state.user = { id: 'owner-1' }
})

describe('/api/devices routes (DEV-001, DEV-023, DEV-025)', () => {
  it('TC-DEV-023-API-01: only the desktop app\'s main process mints a code, on any plan', async () => {
    expect((await mintCode(desktop({ origin: ORIGIN }))).status).toBe(403)
    state.auth = { authMode: 'bearer', user: { id: 'owner-1' } }
    expect((await mintCode(desktop())).status).toBe(401)
    state.auth = { authMode: 'cookie', user: { id: 'owner-1' } } // no plan lookup at all: Free works
    const res = await mintCode(desktop())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ userId: 'owner-1', code: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
  })

  it('TC-DEV-023-API-02: add, check in, get the machine key, list, rename and remove', async () => {
    const { code } = await (await mintCode(desktop())).json()
    const keypair = generateDeviceKeypair()
    const added = await POST(signedPost('/api/devices', { code, public_key: keypair.publicKey, name: 'Legion', platform: 'windows', runtimes: ['codex'] }, keypair))
    expect(added.status).toBe(201)
    const { device } = await added.json()
    expect(device).toEqual({ id: expect.any(String), name: 'Legion', platform: 'windows' })
    expect((await heartbeat(signedPost('/api/devices/heartbeat', { runtimes: ['claude-code'] }, keypair, device.id))).status).toBe(200)
    const key = await (await mcpKey(signedPost('/api/devices/mcp-key', {}, keypair, device.id))).json()
    expect(key.key).toMatch(/^sc-/)
    const listed = await (await GET()).json()
    expect(listed.devices).toEqual([expect.objectContaining({ name: 'Legion', online: true, runtimes: ['claude-code'] })])
    expect(JSON.stringify(listed)).not.toContain(keypair.publicKey)
    const ctx = { params: Promise.resolve({ id: device.id }) }
    const renamed = await PATCH(new Request(ORIGIN, { method: 'PATCH', body: JSON.stringify({ name: 'Gaming PC' }) }), ctx)
    expect((await renamed.json()).device.name).toBe('Gaming PC')
    expect((await DELETE(new Request(ORIGIN, { method: 'DELETE' }), ctx)).status).toBe(200)
    expect((await heartbeat(signedPost('/api/devices/heartbeat', {}, keypair, device.id))).status).toBe(410)
  })

  it('TC-DEV-045-API-01: list_devices exposes only bounded reports for advertised runtimes', async () => {
    const { code } = await (await mintCode(desktop())).json()
    const keypair = generateDeviceKeypair()
    const added = await POST(signedPost('/api/devices', {
      code, public_key: keypair.publicKey, platform: 'windows', runtimes: ['codex'],
    }, keypair))
    const { device } = await added.json()
    const models = Array.from({ length: 40 }, (_, i) => `model-${i}`)
    const report = { runtime: 'codex', models: ['bad name', models[0], ...models],
      default_model: 'retired', default_available: false, secret: 'never returned' }
    expect((await heartbeat(signedPost('/api/devices/heartbeat', {
      runtimes: ['codex'], runtime_models: [report, report, { runtime: 'claude-code', models: ['opus'] }],
    }, keypair, device.id))).status).toBe(200)
    const response = await listDevices(new Request(ORIGIN + '/api/public/v1/devices'))
    const listed = (await response.json()).devices[0]
    expect(listed.runtime_models).toEqual([{ runtime: 'codex', models: models.slice(0, 24),
      default_model: 'retired', default_available: false }])
    expect((await heartbeat(signedPost('/api/devices/heartbeat', { runtimes: ['codex'] }, keypair, device.id))).status).toBe(200)
    const legacy = (await (await listDevices(new Request(ORIGIN + '/api/public/v1/devices'))).json()).devices[0]
    expect(legacy).toMatchObject({ runtimes: ['codex'], runtime_models: [] })
  })

  it('TC-DEV-023-API-03: unsigned or wrongly signed requests are refused with an actionable error', async () => {
    const keypair = generateDeviceKeypair()
    const unsigned = await heartbeat(new Request(ORIGIN + '/api/devices/heartbeat', { method: 'POST', body: '{}' }))
    expect(unsigned.status).toBe(401)
    const bad = await POST(signedPost('/api/devices', { code: 'x', public_key: keypair.publicKey, platform: 'macos' }, keypair))
    expect(bad.status).toBe(400)
    expect((await bad.json()).error).toMatch(/sign-in code/)
    state.user = null
    expect((await GET()).status).toBe(401)
  })
})
