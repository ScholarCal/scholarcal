import { describe, expect, it, vi } from 'vitest'
import { DEVICE_JOB_PUSH_BODY_MAX, QueueDeviceJobNotifier, deviceJobPush, deviceJobQueueKey, type DeviceJobNotifier } from './jobNotifications'
import { memoryDeviceRegistry } from './memoryDeviceStores'
import type { PublicDeviceMessage } from './messages'
import type { DeviceRecord } from './types'

const T0 = new Date('2026-12-10T15:00:00Z')
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
const JOB = '33333333-3333-4333-8333-000000000001'

function world(notifier: DeviceJobNotifier) {
  const env = memoryDeviceRegistry({ notifier })
  const add = (name: string): DeviceRecord => {
    const device: DeviceRecord = {
      id: `22222222-2222-4222-8222-${String(env.devices.length + 1).padStart(12, '0')}`, user_id: 'owner-1', identity_id: 'i', did: 'did', public_key: 'k' + env.devices.length,
      name, platform: 'windows', runtimes: ['codex'], runtime_models: [], mcp_api_key_id: null, approved_at: T0.toISOString(), last_seen_at: T0.toISOString(), revoked_at: null, created_at: T0.toISOString(),
    }
    env.devices.push(device)
    return device
  }
  return { ...env, mac: add('MacBook Air'), pc: add('RXLA_PC_1') }
}

function recorder() {
  const calls: Array<{ what: 'sent' | 'settled'; userId: string; message: PublicDeviceMessage }> = []
  return { calls, notifier: { sent: vi.fn(async (userId: string, message: PublicDeviceMessage) => { calls.push({ what: 'sent', userId, message }) }), settled: vi.fn(async (userId: string, message: PublicDeviceMessage) => { calls.push({ what: 'settled', userId, message }) }) } }
}

const message = (over: Partial<PublicDeviceMessage> = {}): PublicDeviceMessage => ({
  id: JOB, thread_id: JOB, from: { device_id: null, name: 'You', conversation_label: null }, to: { device_id: 'd', name: 'RXLA_PC_1' },
  body: 'Clean up the old build folders\nKeep the logs', runtime: 'codex', model: null, status: 'answered', reply: 'Removed 3 folders, 4.2 GB freed.',
  created_at: T0.toISOString(), expires_at: later(24 * 60).toISOString(), delivered_at: null, answered_at: null, ...over,
})

describe('DEV-041 a finished, failed or timed-out job reaches the owner\'s phone', () => {
  it('TC-DEV-041-01: the push names the agent, the machine and the outcome, with only the answer', () => {
    const done = deviceJobPush(message(), 'answered')
    expect(done.title).toBe('✅ Codex job on RXLA_PC_1 finished')
    expect(done.body).toBe('Removed 3 folders, 4.2 GB freed.')
    expect(done.data).toEqual({ kind: 'device_job', device_message_id: JOB, thread_id: JOB, status: 'answered', deep_link: `scholarcal://agent-jobs/${JOB}` })
    expect(deviceJobPush(message({ runtime: 'claude-code', reply: 'npm test exited 1' }), 'failed').title).toBe('⚠️ Claude Code job on RXLA_PC_1 failed')
    const expired = deviceJobPush(message({ runtime: null, reply: null }), 'expired')
    expect(expired.title).toBe('⌛ Agent job on RXLA_PC_1 timed out')
    expect(expired.body).toBe('No answer within 24 hours.')
  })

  it('TC-DEV-041-02: long words and answers are cut to fit one notification', () => {
    const push = deviceJobPush(message({ body: 'x'.repeat(500), reply: 'y'.repeat(4000) }), 'answered')
    expect(push.body.length).toBeLessThanOrEqual(DEVICE_JOB_PUSH_BODY_MAX)
    expect(push.body).toMatch(/^y+…$/)
  })

  it('TC-DEV-041-03: one push per job: queued for the expiry at send, rewritten when it settles, once', async () => {
    const { calls, notifier } = recorder()
    const { messenger, mac, pc } = world(notifier)
    const messageId = '44444444-4444-4444-8444-000000000001'
    const sent = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'RXLA_PC_1', body: 'Run the tests', runtime: 'codex', messageId }, T0)
    if (!sent.ok) throw new Error(sent.error)
    // A retried send (same message_id) does not queue a second push.
    await messenger.send({ userId: 'owner-1', device: mac }, { to: 'RXLA_PC_1', body: 'Run the tests', runtime: 'codex', messageId }, T0)
    await messenger.collect(pc, later(1))
    const answered = await messenger.answer(pc, sent.value.message.id, { reply: 'All 412 passed.' }, later(2))
    expect(answered.ok).toBe(true)
    // A retried /answer is refused and notifies nothing.
    expect((await messenger.answer(pc, sent.value.message.id, { reply: 'All 412 passed.' }, later(3))).ok).toBe(false)
    expect(calls.map((c) => [c.what, c.userId, c.message.status])).toEqual([['sent', 'owner-1', 'queued'], ['settled', 'owner-1', 'answered']])
    expect(calls[1].message.to.name).toBe('RXLA_PC_1')
  })

  it('TC-DEV-041-04: a failure report settles as failed; a push that cannot be queued never fails the job', async () => {
    const notifier = { sent: vi.fn(async () => { throw new Error('db down') }), settled: vi.fn(async () => { throw new Error('db down') }) }
    const { messenger, mac, pc } = world(notifier)
    const sent = await messenger.send({ userId: 'owner-1', device: mac }, { to: 'RXLA_PC_1', body: 'Deploy' }, T0)
    expect(sent.ok).toBe(true)
    if (!sent.ok) return
    const failed = await messenger.answer(pc, sent.value.message.id, { reply: 'codex exited with code 1', failed: true }, later(1))
    expect(failed).toMatchObject({ ok: true, value: { status: 'failed' } })
    expect(notifier.settled).toHaveBeenCalledWith('owner-1', expect.objectContaining({ status: 'failed' }))
  })

  it('TC-DEV-041-05: the queue row is push-only, keyed by the job, waits for the expiry, and becomes the outcome when it settles', async () => {
    const ops: Array<{ op: string; table: string; value?: any; options?: any; filters: Array<[string, unknown]> }> = []
    const db = {
      from(table: string) {
        const entry: any = { table, filters: [] as Array<[string, unknown]> }
        const chain: any = {
          upsert(value: any, options: any) { Object.assign(entry, { op: 'upsert', value, options }); ops.push(entry); return chain },
          update(value: any) { Object.assign(entry, { op: 'update', value }); ops.push(entry); return chain },
          eq(column: string, value: unknown) { entry.filters.push([column, value]); return chain },
          then(resolve: (value: { error: null }) => void) { resolve({ error: null }) },
        }
        return chain
      },
    }
    const notifier = new QueueDeviceJobNotifier(db, () => later(5))
    await notifier.sent('owner-1', message({ status: 'queued', reply: null }))
    expect(ops[0]).toMatchObject({ op: 'upsert', table: 'notification_queue', options: { onConflict: 'idempotency_key', ignoreDuplicates: true } })
    expect(ops[0].value).toMatchObject({
      user_id: 'owner-1', entity_type: 'agent_message', entity_id: JOB, channel: 'push', status: 'pending',
      scheduled_for: later(24 * 60).toISOString(), idempotency_key: deviceJobQueueKey(JOB), title: '⌛ Codex job on RXLA_PC_1 timed out',
    })
    await notifier.settled('owner-1', message())
    expect(ops[1]).toMatchObject({ op: 'update', value: { title: '✅ Codex job on RXLA_PC_1 finished', scheduled_for: later(5).toISOString(), next_attempt_at: later(5).toISOString() } })
    expect(ops[1].filters).toEqual([['idempotency_key', deviceJobQueueKey(JOB)], ['user_id', 'owner-1'], ['status', 'pending']])
    expect(ops[2]).toMatchObject({ op: 'upsert', value: { idempotency_key: deviceJobQueueKey(JOB), status: 'pending' }, options: { ignoreDuplicates: true } })
  })
})

it('IOS-022 keeps relay instructions out of alerts and reads table rows as text', () => {
  const push = deviceJobPush(message({ body: '<relay from="private">secret', reply:
    '| PR | Status |\n|---|---|\n| [#7](https://example.com) | **Passed** |' }), 'answered')
  expect(push.body).toBe('PR: #7 · Status: Passed')
  expect(push.title).toContain('Codex job on RXLA_PC_1 finished')
})
