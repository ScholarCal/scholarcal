import { describe, expect, it } from 'vitest'
import {
  createNotificationSubscriptionSchema,
  enqueueReminderSchema,
  dispatchRemindersSchema,
  reminderScheduleEntrySchema,
} from './schema'

describe('notifications/schema.ts', () => {
  it('TC-NOTIF-01: parses a valid web push subscription', () => {
    const parsed = createNotificationSubscriptionSchema.parse({
      channel: 'web_push',
      provider: 'webpush',
      endpoint: 'https://push.example.com/sub/abc',
      keys: { p256dh: 'k1', auth: 'k2' },
      device_label: 'Chrome on MacBook',
    })

    expect(parsed.enabled).toBe(true)
  })

  it('TC-NOTIF-02: rejects invalid endpoint URLs', () => {
    const result = createNotificationSubscriptionSchema.safeParse({
      channel: 'web_push',
      endpoint: 'not-a-url',
    })

    expect(result.success).toBe(false)
  })

  it('TC-NOTIF-MOBILE-01: parses APNs and FCM device tokens', () => {
    const apns = createNotificationSubscriptionSchema.parse({
      channel: 'mobile_push',
      provider: 'apns',
      token: 'a'.repeat(64),
      device_label: 'Ethan’s iPhone',
    })
    const fcm = createNotificationSubscriptionSchema.parse({
      channel: 'mobile_push',
      provider: 'fcm',
      token: 'fcm-device-registration-token',
    })

    expect(apns.enabled).toBe(true)
    expect(fcm.provider).toBe('fcm')
  })

  it('TC-NOTIF-MOBILE-02: rejects missing or mismatched native providers', () => {
    expect(createNotificationSubscriptionSchema.safeParse({
      channel: 'mobile_push',
      provider: 'webpush',
      token: 'native-device-registration-token',
    }).success).toBe(false)

    expect(createNotificationSubscriptionSchema.safeParse({
      channel: 'mobile_push',
      token: 'native-device-registration-token',
    }).success).toBe(false)
  })

  it('TC-NOTIF-03: enqueue reminder requires idempotency key and ISO schedule', () => {
    const bad = enqueueReminderSchema.safeParse({
      user_id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9',
      entity_type: 'event',
      entity_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf',
      channel: 'push',
      title: 'Upcoming event',
      body: 'Starts in 10 minutes',
      scheduled_for: 'tomorrow',
      idempotency_key: 'short',
    })
    expect(bad.success).toBe(false)

    const ok = enqueueReminderSchema.safeParse({
      user_id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9',
      entity_type: 'event',
      entity_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf',
      channel: 'push',
      title: 'Upcoming event',
      body: 'Starts in 10 minutes',
      scheduled_for: '2026-03-02T18:00:00.000Z',
      idempotency_key: 'notif-evt-20260302-1800',
    })
    expect(ok.success).toBe(true)
  })

  it('TC-NOTIF-04: dispatch input defaults limit', () => {
    const parsed = dispatchRemindersSchema.parse({})
    expect(parsed.limit).toBe(100)
  })

  it('TC-NOTIF-05: accepts offset and absolute local-time reminder rules', () => {
    expect(reminderScheduleEntrySchema.parse({ offset_minutes: 30 })).toEqual({ offset_minutes: 30 })
    expect(reminderScheduleEntrySchema.parse({
      local_time: '09:00',
      day_relation: 'event_day',
      timezone: 'America/Jamaica',
    })).toEqual({
      local_time: '09:00',
      day_relation: 'event_day',
      timezone: 'America/Jamaica',
    })
  })
})
