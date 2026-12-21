import { describe, expect, it } from 'vitest'
import { memoryDeviceRegistry } from './memoryDeviceStores'
import { MESSAGE_RATE } from './messages'
import type { DeviceRecord } from './types'

const T0 = new Date('2026-11-21T23:00:00Z')
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
const ID = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`

function world() {
  const env = memoryDeviceRegistry()
  const add = (name: string, userId = 'owner-1'): DeviceRecord => {
    const device: DeviceRecord = {
      id: `22222222-2222-4222-8222-${String(env.devices.length + 1).padStart(12, '0')}`, user_id: userId, identity_id: 'i', did: 'did', public_key: 'k' + env.devices.length,
      name, platform: 'macos', runtimes: ['claude-code'], runtime_models: [], mcp_api_key_id: null, approved_at: T0.toISOString(), last_seen_at: T0.toISOString(), revoked_at: null, created_at: T0.toISOString(),
    }
    env.devices.push(device)
    return device
  }
  return { ...env, mac: add('MacBook Air'), legion: add('Legion'), stranger: add('Other PC', 'owner-2') }
}

describe('DeviceMessenger (DEV-027..029)', () => {
  it('TC-DEV-044-01: the requested model survives delivery and redelivery and applies to one turn', async () => {
    const { messenger, mac, legion, messages } = world()
    const sender = { userId: mac.user_id, device: mac }
    const input = { to: legion.id, body: 'Hello', messageId: ID(1), model: 'org/Model_1.0:v2' }
    const first = await messenger.send(sender, input, T0)
    expect(first).toMatchObject({ ok: true, value: { message: { model: input.model } } })
    expect(messages[0]).toMatchObject({ model: input.model })
    const duplicate = await messenger.send(sender, { ...input, model: 'other' }, later(1))
    expect(duplicate).toMatchObject({ value: { created: false, message: { model: input.model } } })
    expect(await messenger.collect(legion, later(2))).toMatchObject([{ model: input.model }])
    const next = await messenger.send(sender, { to: legion.id, body: 'Again', threadId: ID(1) }, later(3))
    expect(next).toMatchObject({ value: { message: { model: null } } })
  })

  it('TC-DEV-044-02: rejects malformed model IDs before storing a message', async () => {
    const { messenger, mac, legion, messages } = world()
    for (const model of ['', 'a b', ' a', 'x\n', '--flag', 'a;b', 'a&b', 'a%b', 'a$b', 'a"b', 'a'.repeat(129), null, 123]) {
      const sent = await messenger.send({ userId: mac.user_id, device: mac }, { to: legion.id, body: 'Hi', model }, T0)
      expect(sent).toMatchObject({ ok: false, status: 400, error: 'INVALID_MODEL' })
    }
    expect(messages).toHaveLength(0)
  })

  it('TC-DEV-027-01: a message to one of your machines is delivered once to that machine and answered by it', async () => {
    const { messenger, mac, legion } = world()
    const sent = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'Remove the old builds', runtime: 'codex' }, T0)
    if (!sent.ok) throw new Error(sent.error)
    expect(sent.value.message).toMatchObject({ status: 'queued', runtime: 'codex', from: { name: 'MacBook Air' }, to: { name: 'Legion' }, body: 'Remove the old builds' })
    expect(await messenger.collect(mac, later(1))).toEqual([])
    const inbox = await messenger.collect(legion, later(1))
    expect(inbox.map((m) => [m.id, m.status])).toEqual([[sent.value.message.id, 'delivered']])
    // Handed over again until it is answered, so a lost check-in loses nothing.
    expect((await messenger.collect(legion, later(2))).map((m) => m.id)).toEqual([sent.value.message.id])
    const answered = await messenger.answer(legion, inbox[0].id, { reply: 'Removed 3 builds.' }, later(3))
    expect(answered).toMatchObject({ ok: true, value: { status: 'answered', reply: 'Removed 3 builds.' } })
    expect(await messenger.collect(legion, later(3))).toEqual([])
    expect((await messenger.recent(mac, later(4)))[0]).toMatchObject({ status: 'answered', reply: 'Removed 3 builds.' })
  })

  it('TC-DEV-027-02: only your own machines can be messaged, by id or by name', async () => {
    const { messenger, mac, legion, stranger, messages } = world()
    expect(await messenger.send({ userId: 'owner-1', device: mac }, { to: stranger.id, body: 'hi' }, T0)).toMatchObject({ ok: false, status: 404, error: 'UNKNOWN_MACHINE' })
    const unknown = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'Other PC', body: 'hi' }, T0)
    expect(unknown).toMatchObject({ ok: false, status: 404 })
    if (!unknown.ok) expect(unknown.message).toContain('MacBook Air, Legion')
    expect((await messenger.send({ userId: 'owner-1', device: mac }, { to: legion.id, body: 'hi' }, T0)).ok).toBe(true)
    expect(messages).toHaveLength(1)
    expect(await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: '   ' }, T0)).toMatchObject({ ok: false, status: 400 })
    expect(await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'x'.repeat(8001) }, T0)).toMatchObject({ ok: false, status: 400 })
    expect(await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'x', runtime: 'bash' }, T0)).toMatchObject({ ok: false, error: 'INVALID_RUNTIME' })
  })

  it('TC-DEV-028-01: a retried message_id never creates a second message', async () => {
    const { messenger, mac, messages } = world()
    const first = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'Run the tests', messageId: ID(1) }, T0)
    const again = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'Run the tests', messageId: ID(1) }, later(1))
    expect(first).toMatchObject({ ok: true, value: { created: true } })
    expect(again).toMatchObject({ ok: true, value: { created: false } })
    expect(messages).toHaveLength(1)
    expect(await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'x', messageId: 'nope' }, T0)).toMatchObject({ ok: false, status: 400 })
  })

  it('TC-DEV-028-02: every message expires after 24 hours and ends in a final state', async () => {
    const { messenger, mac, legion } = world()
    const sent = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'Later' }, T0)
    if (!sent.ok) throw new Error(sent.error)
    const dayLater = later(24 * 60 + 1)
    expect(await messenger.collect(legion, dayLater)).toEqual([])
    expect(await messenger.get('owner-1', sent.value.message.id, dayLater)).toMatchObject({ ok: true, value: { status: 'expired' } })
    expect(await messenger.answer(legion, sent.value.message.id, { reply: 'late' }, dayLater)).toMatchObject({ ok: false, status: 410 })
  })

  it('TC-DEV-029-01: only the machine it was sent to can answer, once; the sender and other owners cannot', async () => {
    const { messenger, mac, legion, stranger } = world()
    const sent = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'Do it' }, T0)
    if (!sent.ok) throw new Error(sent.error)
    const id = sent.value.message.id
    await messenger.collect(legion, later(1))
    expect(await messenger.answer(mac, id, { reply: 'forged' }, later(2))).toMatchObject({ ok: false, status: 404 })
    expect(await messenger.answer(stranger, id, { reply: 'forged' }, later(2))).toMatchObject({ ok: false, status: 404 })
    expect(await messenger.get('owner-2', id, later(2))).toMatchObject({ ok: false, status: 404 })
    expect(await messenger.answer(legion, id, { reply: 'It broke', failed: true }, later(2))).toMatchObject({ ok: true, value: { status: 'failed' } })
    expect(await messenger.answer(legion, id, { reply: 'again' }, later(3))).toMatchObject({ ok: false, status: 409 })
  })

  it('TC-DEV-027-03: follow-ups share a thread, the chat label rides along, and the hourly limit holds', async () => {
    const { messenger, mac } = world()
    const first = await messenger.send({ userId: 'owner-1', device: mac, conversationLabel: 'claude-code-4f2a1c' }, { to: 'legion', body: 'One' }, T0)
    if (!first.ok) throw new Error(first.error)
    expect(first.value.message.from.conversation_label).toBe('claude-code-4f2a1c')
    const next = await messenger.send({ userId: 'owner-1', device: null, conversationLabel: 'not a label!' }, { to: 'legion', body: 'Two', threadId: first.value.message.thread_id }, later(1))
    expect(next).toMatchObject({ ok: true, value: { message: { thread_id: first.value.message.thread_id, from: { name: 'You', device_id: null, conversation_label: null } } } })
    for (let i = 2; i < MESSAGE_RATE.limit; i++) await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'n' + i }, later(2))
    expect(await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'too many' }, later(3))).toMatchObject({ ok: false, status: 429 })
    expect((await messenger.send({ userId: 'owner-1', device: mac }, { to: 'legion', body: 'next hour' }, later(62))).ok).toBe(true)
  })
})
