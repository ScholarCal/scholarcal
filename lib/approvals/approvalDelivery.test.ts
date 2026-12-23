import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { approvalActivityEndPayload, approvalActivityStartPayload, endApprovalActivity } from './approvalLiveActivity'
import { approvalPush } from './approvalPush'
import type { PublicApproval } from './approvals'
import { memoryApprovalDesk } from './memoryApprovalStores'
import { PushApprovalNotifier, approvalQueueKey } from './supabaseApprovalStores'

const t0 = new Date('2026-12-10T14:24:00Z')
const ID = '5a4980e6-708f-44bf-9e60-7d3dcd34196f'
const approval: PublicApproval = {
  id: ID, status: 'pending', action: 'Deploy ramwarden.com to production', detail: null,
  requested_by: { device_id: 'd1', name: 'RXLA_PC_1', conversation_label: null },
  created_at: t0.toISOString(), expires_at: new Date(t0.getTime() + 24 * 3600_000).toISOString(), decided_at: null,
}

/** A Supabase-shaped fake that records writes and answers reads from `tables`. */
function fakeDb(tables: Record<string, any[]>, options: { queueId?: string | null } = {}) {
  const writes: Array<{ table: string; op: string; value: any; filters: Array<[string, unknown]> }> = []
  return {
    writes,
    from(table: string) {
      const entry: any = { table, op: 'select', value: null, filters: [] }
      const chain: any = {
        select() { return chain },
        order() { return chain },
        delete() { return chain },
        upsert(value: any) { Object.assign(entry, { op: 'upsert', value }); writes.push(entry); return chain },
        insert(value: any) { Object.assign(entry, { op: 'insert', value }); writes.push(entry); return chain },
        update(value: any) { Object.assign(entry, { op: 'update', value }); writes.push(entry); return chain },
        eq(column: string, value: unknown) { entry.filters.push([column, value]); return chain },
        limit() { return chain },
        then(resolve: (value: any) => void) {
          if (entry.op === 'upsert') return resolve({ data: options.queueId === null ? [] : [{ id: options.queueId ?? 'q-1' }], error: null })
          if (entry.op !== 'select') return resolve({ data: null, error: null })
          const rows = (tables[table] ?? []).filter((row) => entry.filters.every(([c, v]: [string, unknown]) => row[c] === v))
          resolve({ data: rows, error: null })
        },
      }
      return chain
    },
  }
}

const phone = { user_id: 'owner-1', channel: 'mobile_push', provider: 'apns', endpoint: 'a'.repeat(64), p256dh: null, auth: null, enabled: true }
const ok = { success: true, provider_message_id: 'apns-1', error: null, disable_subscription: false }

describe('DEV-042 approval pushes leave a delivery record', () => {
  it('TC-DEV-042-01: a delivered push is one settled queue row plus one attempt per phone', async () => {
    const db = fakeDb({ notification_subscriptions: [phone, { ...phone, endpoint: 'b'.repeat(64) }] })
    const failed = { success: false, provider_message_id: null, error: 'BadDeviceToken', disable_subscription: true, error_code: 'APNS_BAD_DEVICE_TOKEN' }
    const deliver = vi.fn(async (subscription: any) => (subscription.endpoint.startsWith('a') ? ok : failed))
    await new PushApprovalNotifier(db as any, deliver as any, () => t0, async () => ({ ok: false })).asked(approval, 'owner-1')
    const queue = db.writes.find((w) => w.table === 'notification_queue')!
    expect(queue.value).toMatchObject({
      user_id: 'owner-1', entity_type: 'agent_message', entity_id: ID, channel: 'push', status: 'sent', attempts: 1,
      failure_code: null, idempotency_key: approvalQueueKey(ID), payload: { kind: 'agent_approval', approval_id: ID },
    })
    // Never 'pending': the reminder dispatcher must not send it a second time.
    expect(queue.value.status).not.toBe('pending')
    const attempts = db.writes.find((w) => w.table === 'notification_delivery_attempts')!.value
    expect(attempts).toEqual([
      expect.objectContaining({ queue_id: 'q-1', attempt_number: 1, channel: 'push', outcome: 'delivered', provider_message_id: 'apns-1', error_code: null }),
      expect.objectContaining({ queue_id: 'q-1', attempt_number: 2, outcome: 'dead_letter', error_code: 'APNS_BAD_DEVICE_TOKEN', error_message: 'BadDeviceToken' }),
    ])
  })

  it('TC-DEV-042-02: no phone to reach is recorded as a failure, not silence', async () => {
    const db = fakeDb({ notification_subscriptions: [] })
    await new PushApprovalNotifier(db as any, vi.fn() as any, () => t0, async () => ({ ok: false })).asked(approval, 'owner-1')
    expect(db.writes.find((w) => w.table === 'notification_queue')!.value).toMatchObject({ status: 'failed', failure_code: 'PUSH_PERMISSION_REQUIRED', sent_at: null })
    expect(db.writes.some((w) => w.table === 'notification_delivery_attempts')).toBe(false)
  })

  it('TC-DEV-042-03: a retried request (row already there) writes no second set of attempts', async () => {
    const db = fakeDb({ notification_subscriptions: [phone] }, { queueId: null })
    await new PushApprovalNotifier(db as any, vi.fn(async () => ok) as any, () => t0, async () => ({ ok: false })).asked(approval, 'owner-1')
    expect(db.writes.some((w) => w.table === 'notification_delivery_attempts')).toBe(false)
  })
})

describe('DEV-043 Approve and Decline in view without a long press', () => {
  it('TC-DEV-043-01: the push says where the buttons are', () => {
    expect(approvalPush(approval).body).toBe('Deploy ramwarden.com to production\nHold or swipe down for Approve / Decline')
  })

  it('TC-DEV-043-02: the request uses the activity on one phone and the actionable push on the others', async () => {
    const db = fakeDb({
      notification_subscriptions: ['paired', 'missing', 'failed'].map(installation_id => ({ ...phone, installation_id })),
      live_activity_tokens: [
      { user_id: 'owner-1', installation_id: 'failed', kind: 'push_to_start', enabled: true, token: 'bad' },
      { user_id: 'owner-1', installation_id: 'paired', kind: 'push_to_start', enabled: true, token: 'ab'.repeat(40) },
      { user_id: 'owner-1', kind: 'activity', enabled: true, token: 'cd'.repeat(40), event_id: 'event-1' },
    ] })
    const send = vi.fn(async (token: string) => ({ ok: token !== 'bad' }))
    const push = vi.fn(async (_phone: any, _payload: any) => ok)
    await new PushApprovalNotifier(db as any, push, () => t0, send).asked(approval, 'owner-1')
    expect(send).toHaveBeenCalledTimes(2)
    expect(push.mock.calls.map(([p]) => p.installation_id).sort()).toEqual(['failed', 'missing'])
    expect(push.mock.calls[0][1].data.kind).toBe('agent_approval')
    expect(send).toHaveBeenCalledWith('ab'.repeat(40), approvalActivityStartPayload(approval, t0.getTime()), Date.parse(approval.expires_at))
    const { aps } = approvalActivityStartPayload(approval, t0.getTime())
    expect(aps).toMatchObject({ event: 'start', 'attributes-type': 'NextEventAttributes', attributes: { eventID: `approval-${ID}` }, 'stale-date': Math.floor(Date.parse(approval.expires_at) / 1000) })
    // The keys the widget's ContentState decodes.
    expect(Object.keys(aps['content-state']).sort()).toEqual(['from', 'pinnedAt', 'starts', 'title'])
    expect(aps['content-state']).toMatchObject({ title: approval.action, from: 'RXLA_PC_1' })
  })

  it('TC-DEV-043-03: answering or taking a request back ends its activity; a second answer does not', async () => {
    const env = memoryApprovalDesk([{ id: 'd1', user_id: 'owner-1', name: 'RXLA_PC_1' }])
    const asked = await env.desk.request({ userId: 'owner-1', device: { id: 'd1', name: 'RXLA_PC_1' } }, { action: 'Deploy' }, t0)
    if (!asked.ok) throw new Error(asked.error)
    await env.desk.decide('owner-1', asked.value.approval.id, { decision: 'approve' }, t0)
    await env.desk.decide('owner-1', asked.value.approval.id, { decision: 'decline' }, t0)
    expect(env.ended).toEqual([{ userId: 'owner-1', id: asked.value.approval.id }])
    const other = await env.desk.request({ userId: 'owner-1', device: { id: 'd1', name: 'RXLA_PC_1' } }, { action: 'Restart' }, t0)
    if (!other.ok) throw new Error(other.error)
    await env.desk.withdraw({ userId: 'owner-1', device: { id: 'd1', name: 'RXLA_PC_1' } }, other.value.approval.id, t0)
    expect(env.ended.map((e) => e.id)).toEqual([asked.value.approval.id, other.value.approval.id])
  })

  it('TC-DEV-043-04: the end push goes to that activity\'s update token only, which is then spent', async () => {
    const db = fakeDb({ live_activity_tokens: [
      { user_id: 'owner-1', kind: 'activity', enabled: true, token: 'ef'.repeat(40), event_id: `approval-${ID}` },
      { user_id: 'owner-1', kind: 'activity', enabled: true, token: 'cd'.repeat(40), event_id: 'event-1' },
    ] })
    const send = vi.fn(async () => ({ ok: true }))
    expect(await endApprovalActivity(db, send, 'owner-1', ID, t0.getTime())).toBe(1)
    expect(send).toHaveBeenCalledWith('ef'.repeat(40), approvalActivityEndPayload(t0.getTime()))
    expect(db.writes).toEqual([expect.objectContaining({ table: 'live_activity_tokens', op: 'update', value: { enabled: false }, filters: [['user_id', 'owner-1'], ['token', 'ef'.repeat(40)]] })])
  })

  it('TC-DEV-043-05: the widget draws approval activities with buttons that only open the request, and countdowns leave them up', () => {
    const root = join(__dirname, '../../ios/App')
    const attributes = readFileSync(join(root, 'NextEvent/NextEventAttributes.swift'), 'utf8')
    expect(attributes).toMatch(/var from: String\? = nil/)
    expect(attributes).toContain('eventID.hasPrefix("approval-")')
    const widget = readFileSync(join(root, 'NextEvent/NextEventWidget.swift'), 'utf8')
    expect(widget).toMatch(/if let approvalID = context\.attributes\.approvalID \{\s+ApprovalActivityCard/)
    expect(widget).toMatch(/ApprovalButton\(title: "Decline"[\s\S]*ApprovalButton\(title: "Approve"/)
    expect(widget).toContain('scholarcal://approvals/\\(approvalID)?choice=')
    const plugin = readFileSync(join(root, 'App/NextEventPlugin.swift'), 'utf8')
    expect(plugin).toContain('where old.attributes.eventID != id && old.attributes.approvalID == nil')
    expect(plugin).toContain('!(keepApprovals && activity.attributes.approvalID != nil)')
  })
})
