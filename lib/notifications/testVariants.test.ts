import { describe, expect, it, vi } from 'vitest'
import { applePushPayload } from '@/supabase/functions/_shared/pushPresentation'
import { sendTestNotification } from './testNotification'
import { describeTestNotificationResponse } from './testNotificationSummary'
import { ALL_TEST_VARIANTS, TEST_NOTIFICATION_VARIANTS, resolveTestVariants } from './testVariants'

const now = new Date('2026-11-20T12:00:00Z')
const apple = (id: string) => {
  const payload = resolveTestVariants(id)![0].build(now)
  return applePushPayload(payload, now.getTime()).aps as Record<string, any>
}

describe('test notification types (NTF-019)', () => {
  it('TC-NTF019-01: resolves a type, the default, all, and rejects unknown ids', () => {
    expect(resolveTestVariants(undefined)?.map((v) => v.id)).toEqual(['basic'])
    expect(resolveTestVariants('task_due')?.map((v) => v.id)).toEqual(['task_due'])
    expect(resolveTestVariants(ALL_TEST_VARIANTS)).toHaveLength(TEST_NOTIFICATION_VARIANTS.length)
    expect(resolveTestVariants('nope')).toBeNull()
    expect(resolveTestVariants({})).toBeNull()
    expect(new Set(TEST_NOTIFICATION_VARIANTS.map((v) => v.id)).size).toBe(TEST_NOTIFICATION_VARIANTS.length)
  })

  it('TC-NTF019-02: each type goes through the real presentation rules', () => {
    expect(apple('event_soon')).toMatchObject({
      alert: { title: '📚 Reminder: Physics lecture', body: 'Physics lecture starts in 15 minutes.' },
      'interruption-level': 'time-sensitive',
      category: 'SCHOLARCAL_EVENT_REMINDER',
    })
    expect(apple('event_tomorrow')).toMatchObject({ alert: { title: '📝 Reminder: Chemistry midterm' }, 'interruption-level': 'active' })
    expect(apple('all_day').alert.title).toBe("🎂 Reminder: Sam's birthday")
    expect(apple('all_day').category).toBeUndefined()
    expect(apple('task_due')).toMatchObject({ alert: { title: 'Task due: Problem set 4' }, 'interruption-level': 'active', 'thread-id': 'scholarcal:task_reminder' })
    expect(apple('invitation')['thread-id']).toBe('scholarcal:calendar_invitation_received')
    expect(apple('basic')).toMatchObject({ 'interruption-level': 'time-sensitive', category: 'SCHOLARCAL_EVENT_REMINDER' })
  })

  it('TC-NTF019-03: samples carry no record id, so a tap cannot open a missing event or task', () => {
    for (const variant of TEST_NOTIFICATION_VARIANTS) {
      const { data } = variant.build(now)
      for (const key of ['event_id', 'task_id', 'invitation_id', 'negotiation_id', 'agent_message_id']) expect(data).not.toHaveProperty(key)
    }
  })

  it('TC-NTF019-04: all types send one push each per device, stop at a failure, and expire', async () => {
    const rows = [
      { id: 'a', channel: 'mobile_push', provider: 'apns', endpoint: 'a'.repeat(64), p256dh: null, auth: null, device_label: 'ios ScholarCal app' },
      { id: 'b', channel: 'mobile_push', provider: 'apns', endpoint: 'b'.repeat(64), p256dh: null, auth: null, device_label: 'old phone' },
    ]
    const query: any = { select: () => query, eq: () => query, in: () => query, limit: async () => ({ data: rows, error: null }) }
    const db = { from: () => query }
    const deliver = vi.fn(async (row: any) => row.id === 'b'
      ? { success: false, provider_message_id: null, error: 'Unregistered', disable_subscription: false, error_code: 'APNS_UNREGISTERED' }
      : { success: true, provider_message_id: 'x', error: null, disable_subscription: false })
    const { results } = await sendTestNotification(db, 'u', { now, deliver: deliver as any, variants: resolveTestVariants(ALL_TEST_VARIANTS)! })
    expect(deliver.mock.calls.filter(([row]) => row.id === 'a')).toHaveLength(TEST_NOTIFICATION_VARIANTS.length)
    expect(deliver.mock.calls.filter(([row]) => row.id === 'b')).toHaveLength(1)
    expect(results.map((r) => r.ok)).toEqual([true, false])
    const sent = deliver.mock.calls.map(([, payload]: any[]) => payload.data)
    expect(new Set(sent.map((d) => d.notification_job_id)).size).toBe(TEST_NOTIFICATION_VARIANTS.length)
    // Web push truncates the id to a 32-character topic; the types must still differ there.
    expect(new Set(sent.map((d) => String(d.notification_job_id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32))).size).toBe(TEST_NOTIFICATION_VARIANTS.length)
    expect(sent.every((d) => d.expires_at === '2026-11-20T12:10:00.000Z')).toBe(true)
  })

  it('TC-NTF019-05: the summary counts the notifications when more than one was sent', () => {
    const results = [{ subscription_id: 'a', channel: 'mobile_push' as const, provider: 'apns', device_label: null, ok: true, reason: null, message: null, disabled: false }]
    expect(describeTestNotificationResponse({ success: true, sent: 1, notifications: 6, results })).toMatch(/^6 test notifications sent to 1 of 1 device\./)
    expect(describeTestNotificationResponse({ success: true, sent: 1, notifications: 1, results })).toMatch(/^Test sent to 1 of 1 device\./)
  })
})
