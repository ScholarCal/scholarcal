import { z } from 'zod'

const uuidSchema = z.string().uuid()

export const notificationChannelSchema = z.enum(['web_push', 'mobile_push'])
export const notificationProviderSchema = z.enum(['webpush', 'apns', 'fcm', 'onesignal'])
export const deliveryChannelSchema = z.enum(['in_app', 'email', 'push', 'sms'])
export const reminderScheduleEntrySchema = z.union([
  z.object({
    offset_minutes: z.number().int().min(0).max(43_200),
    channel: deliveryChannelSchema.optional(),
  }),
  z.object({
    local_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    day_relation: z.enum(['event_day', 'day_before']).default('event_day'),
    timezone: z.string().trim().min(1).max(100).optional(),
    channel: deliveryChannelSchema.optional(),
  }),
])
export const queueStatusSchema = z.enum([
  'pending',
  'processing',
  'retry',
  'sent',
  'read',
  'failed',
  'canceled',
  'dead_letter',
  'expired',
])
export const notificationEntityTypeSchema = z.enum([
  'event',
  'task',
  'booking',
  'contact_request',
  'contact_connection',
  'calendar_invitation',
  'agent_message',
  'study_card',
])

export const webPushKeysSchema = z.object({
  p256dh: z.string().min(1),
  auth: z.string().min(1),
})

const subscriptionBaseSchema = z.object({
  device_label: z.string().trim().min(1).max(120).optional(),
  enabled: z.boolean().optional().default(true),
})

const webPushSubscriptionSchema = subscriptionBaseSchema.extend({
  channel: z.literal('web_push'),
  provider: z.literal('webpush').optional().default('webpush'),
  endpoint: z.string().url(),
  keys: webPushKeysSchema,
})

const mobilePushSubscriptionSchema = subscriptionBaseSchema.extend({
  channel: z.literal('mobile_push'),
  provider: z.enum(['apns', 'fcm']),
  installation_id: z.string().uuid().optional(),
  token: z.string().trim().min(16).max(4096).regex(/^\S+$/, 'Token cannot contain whitespace'),
})

export const createNotificationSubscriptionSchema = z.discriminatedUnion('channel', [
  webPushSubscriptionSchema,
  mobilePushSubscriptionSchema,
])

/** By row id (website), or by this device's own push token (NTF-022: phone sign-out). */
export const deleteNotificationSubscriptionSchema = z.union([
  z.object({ id: uuidSchema }).strict(),
  z.object({ token: z.string().trim().min(16).max(4096).regex(/^\S+$/, 'Token cannot contain whitespace') }).strict(),
])

export const enqueueReminderSchema = z.object({
  user_id: uuidSchema,
  entity_type: notificationEntityTypeSchema,
  entity_id: uuidSchema,
  channel: deliveryChannelSchema,
  title: z.string().min(1).max(300),
  body: z.string().min(1).max(4000),
  payload: z.record(z.unknown()).optional().default({}),
  scheduled_for: z.string().datetime(),
  expires_at: z.string().datetime().optional(),
  max_attempts: z.number().int().min(1).max(20).optional().default(5),
  idempotency_key: z.string().min(8).max(200),
})

export const dispatchRemindersSchema = z.object({
  limit: z.number().int().min(1).max(500).optional().default(100),
  now_iso: z.string().datetime().optional(),
})

export type CreateNotificationSubscriptionInput = z.infer<typeof createNotificationSubscriptionSchema>
export type DeleteNotificationSubscriptionInput = z.infer<typeof deleteNotificationSubscriptionSchema>
export type EnqueueReminderInput = z.infer<typeof enqueueReminderSchema>
export type DispatchRemindersInput = z.infer<typeof dispatchRemindersSchema>
export type ReminderScheduleInput = z.infer<typeof reminderScheduleEntrySchema>
