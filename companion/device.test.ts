import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { memoryDeviceRegistry } from '@/lib/devices/memoryDeviceStores'
import { signedRequestParts } from '@/lib/devices/registry'

const load = createRequire(import.meta.url)
const { ChatRuntimes } = load('./chat-runtimes.js')
const { DeviceMembership, DeviceVault, defaultDeviceName, detectModelPresence } = load('./device.js')

// Stands in for Electron safeStorage (OS keychain encryption).
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from('sealed:' + Buffer.from(value).toString('base64')),
  decryptString: (value: Buffer) => Buffer.from(String(value).slice(7), 'base64').toString(),
}

/** A fetch that answers like the /api/devices routes, backed by the real registry. */
function serverFetch(env = memoryDeviceRegistry()) {
  const fetchImpl = async (url: string, init: RequestInit) => {
    const request = new Request(url, init)
    const raw = await request.text()
    const parts = signedRequestParts(request, raw)
    const body = raw ? JSON.parse(raw) : {}
    const now = new Date()
    const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status })
    const path = new URL(url).pathname
    if (path === '/api/devices') {
      const result = await env.registry.enroll({ code: body.code, publicKey: body.public_key, name: body.name, platform: body.platform, runtimes: body.runtimes }, parts, now)
      return result.ok ? json(201, { device: { id: result.value.device.id, name: result.value.device.name } }) : json(result.status, { code: result.error, error: result.message })
    }
    const auth = await env.registry.authenticate(parts, now)
    if (!auth.ok) return json(auth.status, { code: auth.error, error: auth.message })
    if (path === '/api/devices/mcp-key') return json(200, await env.registry.issueMcpKey(auth.value))
    const device = await env.registry.heartbeat(auth.value, body.runtimes, now, body.runtime_models)
    return json(200, { device: { id: device.id, name: device.name } })
  }
  return { env, fetchImpl }
}

function membership(fetchImpl: any, profile = mkdtempSync(join(tmpdir(), 'scholarcal-device-')), detectPresence?: () => Promise<unknown>) {
  const vault = new DeviceVault({ fs, profile, safeStorage })
  return { profile, vault, m: new DeviceMembership({ vault, origin: 'https://scholarcal.com', fetchImpl, detectRuntimes: async () => ['codex'], detectPresence, platform: 'win32' }) }
}

describe('companion device key and membership (DEV-001, DEV-023, DEV-025)', () => {
  it('TC-DEV-001-CMP-01: the owner\'s Add tap registers one key; the private half is stored only sealed by the keychain', async () => {
    const { env, fetchImpl } = serverFetch()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    const { m, profile } = membership(fetchImpl)
    expect(m.offerCode(code, 'owner-1')).toBe(true)
    expect(await m.enroll('Legion')).toEqual({ ok: true })
    m.stop()
    expect(env.devices).toHaveLength(1)
    expect(env.devices[0]).toMatchObject({ name: 'Legion', platform: 'windows', runtimes: ['codex'] })
    expect(m.mcpKey).toMatch(/^sc-device-/)
    const file = readFileSync(join(profile, 'device.json'), 'utf8')
    const saved = JSON.parse(file)
    expect(saved.publicKey).toBe(env.devices[0].public_key)
    expect(file).not.toContain(m.state.keypair.privateKey)
    expect(file).not.toContain(m.mcpKey)
    // A restart reads the same key back: one key per machine, not per launch.
    const again = membership(fetchImpl, profile).m
    expect(again.enrolled).toBe(true)
    expect(again.state.keypair.publicKey).toBe(saved.publicKey)
    expect(again.offerCode('another-code-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'owner-1')).toBe(false)
  })

  it('TC-DEV-023-CMP-01: check-ins keep the machine online and pick up its new name', async () => {
    const { env, fetchImpl } = serverFetch()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    const { m } = membership(fetchImpl)
    m.offerCode(code, 'owner-1')
    await m.enroll('DESKTOP-7Q2')
    m.stop()
    await env.registry.rename('owner-1', env.devices[0].id, 'Windows PC', new Date())
    await m.heartbeat()
    expect(m.online).toBe(true)
    expect(m.name).toBe('Windows PC')
    expect((await env.registry.list('owner-1', new Date()))[0]).toMatchObject({ name: 'Windows PC', online: true })
  })

  it('TC-DEV-023-CMP-02: a machine removed on another device forgets its key on the next check-in', async () => {
    const { env, fetchImpl } = serverFetch()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    const { m } = membership(fetchImpl)
    m.offerCode(code, 'owner-1')
    await m.enroll('Mac')
    m.stop()
    await env.registry.remove('owner-1', env.devices[0].id, new Date())
    await m.heartbeat()
    expect(m.enrolled).toBe(false)
    expect(m.mcpKey).toBeNull()
  })

  it('TC-DEV-001-CMP-02: without OS keychain encryption nothing is enrolled or saved', async () => {
    const { env, fetchImpl } = serverFetch()
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    const profile = mkdtempSync(join(tmpdir(), 'scholarcal-device-'))
    const vault = new DeviceVault({ fs, profile, safeStorage: { ...safeStorage, isEncryptionAvailable: () => false } })
    const m = new DeviceMembership({ vault, origin: 'https://scholarcal.com', fetchImpl })
    m.offerCode(code, 'owner-1')
    expect(await m.enroll('Mac')).toMatchObject({ ok: false, reason: 'no-keychain' })
    expect(env.devices).toHaveLength(0)
    expect(fs.existsSync(join(profile, 'device.json'))).toBe(false)
  })

  it('TC-DEV-010-CMP-01: signed heartbeats advertise only local targets that pass the probe', async () => {
    const { env, fetchImpl } = serverFetch()
    const heartbeats: unknown[] = []
    const { profile, m } = membership(async (url: string, init: RequestInit) => {
      if (url.endsWith('/heartbeat')) heartbeats.push(JSON.parse(String(init.body)))
      return fetchImpl(url, init)
    })
    fs.writeFileSync(join(profile, 'claude'), '')
    fs.writeFileSync(join(profile, 'codex'), '')
    const probes: string[] = []
    const chatRuntimes = new ChatRuntimes({
      readSettings: () => ({
        local: { model: 'owner/model', baseUrl: 'http://127.0.0.1:1234/v1', key: 'local-secret' },
        openRouterKey: 'router-secret',
      }),
      fetchImpl: async (url: string, request: RequestInit) => {
        if (url.endsWith('/api/tags')) {
          return Response.json({ models: [{ name: 'bad-model' }, { name: 'llama3.2:latest' }, { name: 'bad name; x' }] })
        }
        const { model } = JSON.parse(String(request.body))
        probes.push(model)
        return Response.json({ choices: [{ message: { content: model === 'bad-model' ? 'Unable' : 'SCHOLARCAL_OK' } }] })
      },
    })
    m.start = () => {} // Drive the heartbeat explicitly in this test.
    m.detectPresence = () => detectModelPresence({ fs, env: { PATH: profile }, platform: 'linux', home: profile, chatRuntimes })
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    m.offerCode(code, 'owner-1')
    expect(await m.enroll('Mac')).toMatchObject({ ok: true })
    expect(env.devices[0].runtimes).toEqual(['claude-code', 'codex', 'openrouter', 'local:owner/model'])
    await m.heartbeat()
    await m.heartbeat()
    expect(env.devices[0].runtimes).toEqual(['claude-code', 'codex', 'openrouter', 'ollama:llama3.2:latest', 'local:owner/model'])
    const [device] = await env.registry.list('owner-1', new Date())
    expect(device.runtime_models.filter(({ runtime }) => runtime.startsWith('local:') || runtime.startsWith('ollama:'))).toEqual([
      { runtime: 'ollama:llama3.2:latest', models: ['llama3.2:latest'] },
      { runtime: 'local:owner/model', models: ['owner/model'] },
    ])
    expect(heartbeats).toHaveLength(2)
    for (const heartbeat of heartbeats) {
      expect(Object.keys(heartbeat as object).sort()).toEqual(['runtime_models', 'runtimes'])
      expect(JSON.stringify(heartbeat)).not.toMatch(/local-secret|router-secret|127\.0\.0\.1|bad-model/)
    }
    expect(probes).toEqual(['owner/model', 'bad-model', 'llama3.2:latest'])
  })

  it('TC-DEV-045-CMP-01: discovers models locally and sends them in the signed heartbeat', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'scholarcal-models-'))
    const codexHome = join(dir, 'codex-config')
    const claudeHome = join(dir, 'claude-config')
    fs.mkdirSync(codexHome)
    fs.mkdirSync(claudeHome)
    fs.writeFileSync(join(dir, 'claude'), '')
    fs.writeFileSync(join(dir, 'codex'), '')
    fs.writeFileSync(join(codexHome, 'config.toml'), 'model = "retired" # default\n[profiles.test]\nmodel = "listed"')
    fs.writeFileSync(join(codexHome, 'models_cache.json'), JSON.stringify({ models: [
      { slug: 'listed', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' },
      { slug: 'unsafe name', visibility: 'list' }, { slug: 'listed', visibility: 'list' },
    ] }))
    fs.writeFileSync(join(claudeHome, 'settings.json'), JSON.stringify({ model: 'team-sonnet' }))
    const tags = async (url: string) => url.endsWith('/api/tags')
      ? Response.json({ models: [{ name: 'llama:latest' }, { name: 'bad name' }] })
      : Response.json({ choices: [{ message: { content: 'SCHOLARCAL_OK' } }] })
    const detect = () => detectModelPresence({ fs, platform: 'linux', home: dir, fetchImpl: tags,
      env: { PATH: dir, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome } })
    const { env, fetchImpl } = serverFetch()
    const { m } = membership(fetchImpl, dir, detect)
    const { code } = await env.registry.mintEnrollmentCode('owner-1', new Date())
    m.offerCode(code, 'owner-1')
    expect(await m.enroll('Legion')).toEqual({ ok: true })
    m.stop()
    await m.heartbeat()
    expect((await env.registry.list('owner-1', new Date()))[0]).toMatchObject({
      runtimes: ['claude-code', 'codex', 'ollama:llama:latest'],
      runtime_models: [
        { runtime: 'claude-code', models: ['team-sonnet', 'sonnet', 'opus', 'haiku'], default_model: 'team-sonnet' },
        { runtime: 'codex', models: ['listed'], default_model: 'retired', default_available: false },
        { runtime: 'ollama:llama:latest', models: ['llama:latest'] },
      ],
    })
  })

  it('TC-DEV-023-CMP-03: the default name is the computer\'s own name', () => {
    expect(defaultDeviceName({ platform: 'darwin', execFileSync: () => "RXLA's MacBook Air\n", hostname: () => 'x' })).toBe("RXLA's MacBook Air")
    expect(defaultDeviceName({ platform: 'win32', execFileSync: () => '', hostname: () => 'LEGION-7I' })).toBe('LEGION-7I')
  })
})
