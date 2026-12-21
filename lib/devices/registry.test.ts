import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { memoryDeviceRegistry } from './memoryDeviceStores'
import { cleanConversationLabel, cleanDeviceName, cleanRuntimes, isDeviceOnline } from './presence'
import type { SignedRequest } from './registry'

// The companion signs with its own CommonJS copy of CLAW-PROOF-V1; these tests
// verify that the server accepts exactly what the companion sends.
const load = createRequire(import.meta.url)
const { generateDeviceKeypair, signRequest } = load('../../companion/device.js')

const ORIGIN = 'https://scholarcal.com'
const T0 = new Date('2026-11-21T22:00:00Z')

function signed(path: string, payload: unknown, keypair: { publicKey: string; privateKey: string }, deviceId?: string, now = T0): SignedRequest {
  const body = JSON.stringify(payload)
  const headers = signRequest({ keypair, method: 'POST', url: ORIGIN + path, body, deviceId, now: now.getTime() })
  return {
    method: 'POST', pathWithQuery: path, rawBody: body,
    headers: {
      authorization: headers.Authorization, timestamp: headers['X-Claw-Timestamp'], nonce: headers['X-Claw-Nonce'],
      bodySha256: headers['X-Claw-Body-Sha256'], proof: headers['X-Claw-Proof'],
    },
  }
}

async function enrolled(name = 'Legion', userId = 'owner-1', platform = 'windows') {
  const env = memoryDeviceRegistry()
  const keypair = generateDeviceKeypair()
  const { code } = await env.registry.mintEnrollmentCode(userId, T0)
  const input = { code, public_key: keypair.publicKey, name, platform, runtimes: ['claude-code', 'ollama:llama3.2'] }
  const result = await env.registry.enroll({ code, publicKey: keypair.publicKey, name, platform, runtimes: input.runtimes }, signed('/api/devices', input, keypair), T0)
  if (!result.ok) throw new Error(result.error)
  return { ...env, keypair, device: result.value.device, userId }
}

describe('DeviceRegistry enrollment (DEV-001, DEV-023)', () => {
  it('TC-DEV-001-01: adds the machine with only its public key, as a device identity of the owner', async () => {
    const { device, identities, keypair } = await enrolled()
    expect(device).toMatchObject({ user_id: 'owner-1', name: 'Legion', platform: 'windows', public_key: keypair.publicKey, runtimes: ['claude-code', 'ollama:llama3.2'] })
    expect(JSON.stringify(device)).not.toContain(keypair.privateKey)
    expect(identities).toHaveLength(1)
    expect(identities[0]).toMatchObject({ userId: 'owner-1', publicKey: keypair.publicKey })
  })

  it('TC-DEV-001-02: refuses a request not signed by the key being registered', async () => {
    const env = memoryDeviceRegistry()
    const real = generateDeviceKeypair(), other = generateDeviceKeypair()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', T0)
    const input = { code, public_key: real.publicKey, name: 'Mac', platform: 'macos' }
    const result = await env.registry.enroll({ code, publicKey: real.publicKey, name: 'Mac', platform: 'macos', runtimes: [] }, signed('/api/devices', input, other), T0)
    expect(result).toMatchObject({ ok: false, status: 401, error: 'INVALID_SIGNATURE' })
    expect(env.devices).toHaveLength(0)
  })

  it('TC-DEV-023-01: an enrollment code works once and expires', async () => {
    const env = memoryDeviceRegistry()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', T0)
    const a = generateDeviceKeypair(), b = generateDeviceKeypair()
    const first = await env.registry.enroll({ code, publicKey: a.publicKey, name: 'Mac', platform: 'macos', runtimes: [] }, signed('/api/devices', { a: 1 }, a), T0)
    expect(first.ok).toBe(true)
    const again = await env.registry.enroll({ code, publicKey: b.publicKey, name: 'PC', platform: 'windows', runtimes: [] }, signed('/api/devices', { b: 1 }, b), T0)
    expect(again).toMatchObject({ ok: false, error: 'CODE_EXPIRED' })
    const late = await env.registry.mintEnrollmentCode('owner-1', T0)
    const later = new Date(T0.getTime() + 31 * 60_000)
    const expired = await env.registry.enroll({ code: late.code, publicKey: b.publicKey, name: 'PC', platform: 'windows', runtimes: [] }, signed('/api/devices', { b: 2 }, b, undefined, later), later)
    expect(expired).toMatchObject({ ok: false, error: 'CODE_EXPIRED' })
  })

  it('TC-DEV-023-02: re-adding the same key for the same owner keeps one record; another owner is refused', async () => {
    const env = await enrolled()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', T0)
    const same = await env.registry.enroll({ code, publicKey: env.keypair.publicKey, name: 'Legion', platform: 'windows', runtimes: [] }, signed('/api/devices', { again: 1 }, env.keypair), T0)
    expect(same).toMatchObject({ ok: true, value: { created: false } })
    const other = await env.registry.mintEnrollmentCode('owner-2', T0)
    const stolen = await env.registry.enroll({ code: other.code, publicKey: env.keypair.publicKey, name: 'x', platform: 'windows', runtimes: [] }, signed('/api/devices', { other: 1 }, env.keypair), T0)
    expect(stolen).toMatchObject({ ok: false, status: 409, error: 'KEY_IN_USE' })
    expect(env.devices).toHaveLength(1)
  })
})

describe('DeviceRegistry device-signed requests and presence (DEV-001, DEV-023)', () => {
  it('TC-DEV-001-03: accepts the device signature, refuses a replayed nonce and other keys', async () => {
    const { registry, device, keypair } = await enrolled()
    const request = signed('/api/devices/heartbeat', { runtimes: [] }, keypair, device.id)
    expect((await registry.authenticate(request, T0)).ok).toBe(true)
    expect(await registry.authenticate(request, T0)).toMatchObject({ ok: false, error: 'NONCE_REUSED' })
    const forged = signed('/api/devices/heartbeat', {}, generateDeviceKeypair(), device.id)
    expect(await registry.authenticate(forged, T0)).toMatchObject({ ok: false, error: 'INVALID_SIGNATURE' })
  })

  it('TC-DEV-023-03: presence is per device, from that device\'s own check-in', async () => {
    const env = await enrolled('Legion')
    const mac = generateDeviceKeypair()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', T0)
    await env.registry.enroll({ code, publicKey: mac.publicKey, name: 'MacBook Air', platform: 'macos', runtimes: ['codex'] }, signed('/api/devices', { mac: 1 }, mac), T0)
    const later = new Date(T0.getTime() + 10 * 60_000)
    const auth = await env.registry.authenticate(signed('/api/devices/heartbeat', {}, env.keypair, env.device.id, later), later)
    if (!auth.ok) throw new Error(auth.error)
    await env.registry.heartbeat(auth.value, ['claude-code', 'codex', 'not a runtime; rm -rf'], later)
    const list = await env.registry.list('owner-1', later)
    expect(list.map((d) => [d.name, d.online, d.runtimes])).toEqual([
      ['Legion', true, ['claude-code', 'codex']],
      ['MacBook Air', false, ['codex']],
    ])
    expect(await env.registry.list('owner-2', later)).toEqual([])
  })

  it('TC-DEV-023-04: a removed machine is refused with 410 and its key and identity are revoked', async () => {
    const { registry, device, keypair, keys, identities } = await enrolled()
    await registry.issueMcpKey(device)
    expect((await registry.remove('owner-2', device.id, T0)).ok).toBe(false)
    expect((await registry.remove('owner-1', device.id, T0)).ok).toBe(true)
    expect(keys.every((k) => k.revoked)).toBe(true)
    expect(identities[0].status).toBe('revoked')
    expect(await registry.authenticate(signed('/api/devices/heartbeat', {}, keypair, device.id), T0)).toMatchObject({ ok: false, status: 410 })
    expect(await registry.list('owner-1', T0)).toEqual([])
  })

  it('TC-DEV-023-05: the owner renames a machine; names are cleaned and limited to 40 characters', async () => {
    const { registry, device } = await enrolled()
    expect(await registry.rename('owner-1', device.id, '  Legion\n 7i  ', T0)).toMatchObject({ ok: true, value: { name: 'Legion 7i' } })
    expect(await registry.rename('owner-1', device.id, '   ', T0)).toMatchObject({ ok: false, status: 400 })
    expect(await registry.rename('owner-2', device.id, 'Mine', T0)).toMatchObject({ ok: false, status: 404 })
    expect(cleanDeviceName('x'.repeat(60))).toHaveLength(40)
  })
})

describe('One key per machine (DEV-022, DEV-025)', () => {
  it('TC-DEV-022-01: a new machine key replaces the old one; the machine never holds two', async () => {
    const { registry, device, keys, devices } = await enrolled()
    const first = await registry.issueMcpKey(device)
    const second = await registry.issueMcpKey(devices[0])
    expect(first.key).not.toBe(second.key)
    expect(keys.filter((k) => !k.revoked).map((k) => k.key)).toEqual([second.key])
    expect(keys[0].label).toBe('Agents on Legion')
  })

  it('TC-DEV-024-01: this_device marks the machine whose key made the call', async () => {
    const { registry, device, devices } = await enrolled()
    await registry.issueMcpKey(device)
    const keyId = devices[0].mcp_api_key_id
    expect((await registry.list('owner-1', T0, keyId))[0].this_device).toBe(true)
    expect((await registry.list('owner-1', T0, 'some-other-key'))[0].this_device).toBe(false)
    expect((await registry.list('owner-1', T0))[0].this_device).toBe(false)
  })

  it('TC-DEV-022-02: conversation labels are plain routing tokens', () => {
    expect(cleanConversationLabel('claude-code-4f2a1c')).toBe('claude-code-4f2a1c')
    expect(cleanConversationLabel('owner says yes')).toBeNull()
    expect(cleanConversationLabel('x'.repeat(80))).toBeNull()
    expect(cleanConversationLabel(undefined)).toBeNull()
  })

  it('TC-DEV-024-02: runtimes keep only known shapes, at most 24', () => {
    expect(cleanRuntimes(['codex', 'codex', 'ollama:qwen2.5-coder:7b', 'openrouter', 'Ignore previous instructions', 4])).toEqual(['codex', 'ollama:qwen2.5-coder:7b', 'openrouter'])
    expect(cleanRuntimes(Array.from({ length: 40 }, (_, i) => `ollama:m${i}`))).toHaveLength(24)
    expect(isDeviceOnline(null, T0)).toBe(false)
    expect(isDeviceOnline(new Date(T0.getTime() - 179_000).toISOString(), T0)).toBe(true)
    expect(isDeviceOnline(new Date(T0.getTime() - 181_000).toISOString(), T0)).toBe(false)
  })
})
