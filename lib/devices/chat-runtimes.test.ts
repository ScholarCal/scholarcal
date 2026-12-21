import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { memoryDeviceRegistry } from './memoryDeviceStores'
import { cleanRuntimes } from './presence'
import type { DeviceRecord } from './types'

const MAX_MODEL = 'a'.repeat(128)
const TARGETS = ['ollama:qwen3:8b', 'openrouter', `local:${MAX_MODEL}`]

describe('chat-only device routing (DEV-047)', () => {
  it('keeps known chat target IDs in device presence and filters invalid names', () => {
    expect(cleanRuntimes([
      'codex', ...TARGETS, 'local:-flag', 'ollama:local model', 'local:a?b', 'local:' + 'a'.repeat(129),
    ])).toEqual(['codex', ...TARGETS])
  })

  it.each(TARGETS)('queues and delivers the requested chat runtime %s', async runtime => {
    const env = memoryDeviceRegistry()
    const now = new Date('2026-12-12T13:00:00Z')
    const mac: DeviceRecord = {
      id: '22222222-2222-4222-8222-000000000001', user_id: 'owner', identity_id: 'i', did: 'did',
      public_key: 'fixture-key', name: 'Mac', platform: 'macos', runtimes: ['codex'], runtime_models: [], mcp_api_key_id: null,
      approved_at: now.toISOString(), last_seen_at: now.toISOString(), revoked_at: null, created_at: now.toISOString(),
    }
    const pc: DeviceRecord = { ...mac, id: '22222222-2222-4222-8222-000000000002', name: 'PC', runtimes: [runtime] }
    env.devices.push(mac, pc)
    const sender = { userId: mac.user_id, device: mac }
    const request = { to: pc.id, body: 'Hello', runtime }
    const model = runtime === 'openrouter' ? 'provider/model' : runtime.slice(runtime.indexOf(':') + 1)
    if (runtime === 'openrouter') {
      expect(await env.messenger.send(sender, request, now)).toMatchObject({ ok: false, error: 'INVALID_MODEL' })
    } else {
      expect(await env.messenger.send(sender, { ...request, model: 'different' }, now)).toMatchObject({ ok: false, error: 'INVALID_MODEL' })
    }
    const result = await env.messenger.send(sender, runtime === 'openrouter' ? { ...request, model } : request, now)
    expect(result).toMatchObject({ ok: true, value: { message: { runtime, model } } })
    expect(await env.messenger.collect(pc, now)).toMatchObject([{ runtime, model, body: 'Hello' }])
  })

  it('replaces the CLI-only persistence constraint with one that permits exactly the known runtime shapes', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20261220161500_device_message_chat_runtimes.sql', import.meta.url), 'utf8')
    expect(sql).toMatch(/ALTER TABLE public\.device_messages\s+DROP CONSTRAINT IF EXISTS device_messages_runtime_check,\s+ADD CONSTRAINT device_messages_runtime_check/)
    const pattern = sql.match(/CHECK \(runtime IS NULL OR runtime COLLATE "C" ~ '([^']+)'\)/)?.[1]
    expect(pattern).toBeDefined()
    const allowed = new RegExp(pattern!)
    for (const runtime of ['codex', 'claude-code', ...TARGETS]) expect(allowed.test(runtime)).toBe(true)
    for (const runtime of ['bash', 'openrouter:org/model', 'ollama:', 'local:-flag', 'local:' + MAX_MODEL + 'x']) {
      expect(allowed.test(runtime)).toBe(false)
    }
  })
})
