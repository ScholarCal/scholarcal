import { deliverApnsPush } from './deliverMobilePush'
import { describe, expect, it, vi } from 'vitest'
import {
  dispatchDueNotifications,
  notificationBodyWithActionUrl,
  type ClaimedNotificationJob,
} from './dispatchWorker'

const NOW = new Date('2026-03-16T14:30:00.000Z')

function workerDb({
  jobs,
  settings = [],
  subscriptions = [],
  settleStatus = 'sent',
  claimCurrent = true,
}: {
  jobs: ClaimedNotificationJob[]
  settings?: any[]
  subscriptions?: any[]
  settleStatus?: string
  claimCurrent?: boolean
}) {
  const rpc = vi.fn(async (name: string) => {
    if (name === 'claim_notification_jobs') return { data: jobs, error: null }
    if (name === 'complete_notification_job') return { data: settleStatus, error: null }
    if (name === 'defer_notification_job') return { data: 'retry', error: null }
    if (name === 'notification_claim_is_current') return { data: claimCurrent, error: null }
    if (name === 'heartbeat_notification_scheduler') return { data: null, error: null }
    throw new Error(`unexpected rpc ${name}`)
  })
  const subscriptionUpdateEq: any = vi.fn(() => ({ eq: subscriptionUpdateEq, error: null }))
  const subscriptionUpdate = vi.fn(() => ({ eq: subscriptionUpdateEq }))
  const from = vi.fn((table: string) => {
    if (table === 'user_settings') {
      return { select: vi.fn(() => ({ in: vi.fn(async () => ({ data: settings, error: null })) })) }
    }
    if (table === 'ios_surface_claims') return {
      upsert: () => ({ select: async () => ({ data: [{}] }) }),
      delete: () => { const chain = { eq: () => chain }; return chain },
    }
    if (table === 'notification_subscriptions') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            eq: vi.fn(() => ({ limit: vi.fn(async () => ({ data: subscriptions, error: null })) })),
          })),
        })),
        update: subscriptionUpdate,
      }
    }
    throw new Error(`unexpected table ${table}`)
  })
  return { db: { rpc, from }, rpc, subscriptionUpdate, subscriptionUpdateEq }
}

function job(overrides: Partial<ClaimedNotificationJob> = {}): ClaimedNotificationJob {
  return {
    id: 'queue-1',
    user_id: 'user-1',
    channel: 'in_app',
    title: 'Reminder',
    body: 'Biology starts soon',
    payload: { event_id: 'event-1' },
    claim_token: '11111111-1111-4111-8111-111111111111',
    expires_at: '2026-03-16T15:00:00.000Z',
    ...overrides,
  }
}

describe('dispatchDueNotifications', () => {
  it('TC-NOTIF-WORKER-00: appends a response URL only when a job carries one', () => {
    expect(notificationBodyWithActionUrl('Invitation body', {
      url: 'https://scholarcal.com/i/opaque-token',
    })).toBe('Invitation body\n\nRespond: https://scholarcal.com/i/opaque-token')
    expect(notificationBodyWithActionUrl('Invitation body', null)).toBe('Invitation body')
  })
  it('TC-NOTIF-WORKER-01: settles a claimed in-app job by claim token', async () => {
    const { db, rpc } = workerDb({ jobs: [job()] })
    const result = await dispatchDueNotifications({ db, now: NOW })

    expect(result).toMatchObject({ scanned: 1, processed: 1, sent: 1, failed: 0 })
    expect(rpc).toHaveBeenCalledWith('claim_notification_jobs', expect.objectContaining({
      p_lease_seconds: 120,
    }))
    expect(rpc).toHaveBeenCalledWith('complete_notification_job', expect.objectContaining({
      p_queue_id: 'queue-1',
      p_claim_token: '11111111-1111-4111-8111-111111111111',
      p_success: true,
    }))
  })

  it('TC-NOTIF-WORKER-02: schedules a retry for a transient push failure', async () => {
    const { db, rpc } = workerDb({
      jobs: [job({ channel: 'push' })],
      settings: [{ user_id: 'user-1', notify_push: true }],
      subscriptions: [{ channel: 'web_push', provider: 'webpush', endpoint: 'https://push.test', p256dh: 'p', auth: 'a' }],
      settleStatus: 'retry',
    })
    const deliverPush = vi.fn(async () => ({
      success: false,
      provider_message_id: null,
      error: 'provider timeout',
      disable_subscription: false,
    }))
    const result = await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })

    expect(result).toMatchObject({ retrying: 1, failed: 1 })
    expect(rpc).toHaveBeenCalledWith('complete_notification_job', expect.objectContaining({
      p_success: false,
      p_retryable: true,
      p_error_code: 'PUSH_PROVIDER_RETRYING',
    }))
  })

  it('NTF-027: sends only the newest token per installation, keeping other phones and unknown IDs', async () => {
    const phone = { channel: 'mobile_push', provider: 'apns', installation_id: 'first' }
    const { db } = workerDb({
      jobs: [job({ channel: 'push' })],
      settings: [{ user_id: 'user-1', notify_push: true }],
      subscriptions: [
        { ...phone, endpoint: 'old', updated_at: '2026-01-01' },
        { ...phone, endpoint: 'new', updated_at: '2026-02-01' },
        { ...phone, endpoint: 'other', installation_id: 'second' },
        { ...phone, endpoint: 'legacy1', installation_id: null },
        { ...phone, endpoint: 'legacy2', installation_id: null },
      ],
    })
    const deliverPush = vi.fn().mockResolvedValue({ success: true, provider_message_id: null, error: null })
    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })
    expect(deliverPush.mock.calls.map(([row]) => row.endpoint)).toEqual(['new', 'other', 'legacy1', 'legacy2'])
  })

  it('NTF-027: a real APNs 410 classification disables only the rejected endpoint', async () => {
    const { db, subscriptionUpdate, subscriptionUpdateEq } = workerDb({
      jobs: [job({ channel: 'push' })],
      settings: [{ user_id: 'user-1', notify_push: true }],
      subscriptions: [{ channel: 'mobile_push', provider: 'apns', endpoint: 'retired' }],
    })
    await dispatchDueNotifications({ db, now: NOW, dependencies: {
      deliverPush: (row, payload) => deliverApnsPush(row.endpoint, payload, {
        authorization: 'test', topic: 'test', environment: 'production',
        request: async () => ({ status: 410, headers: {}, body: JSON.stringify({ reason: 'Unregistered' }) }),
      }),
    } })
    expect(subscriptionUpdate).toHaveBeenCalledWith({ enabled: false })
    expect(subscriptionUpdateEq.mock.calls).toEqual([['user_id', 'user-1'], ['endpoint', 'retired'], ['provider', 'apns']])
  })

  it('TC-NTF011-14: retires a dead APNs token and settles without PUSH_PROVIDER_RETRYING', async () => {
    const { db, rpc, subscriptionUpdate, subscriptionUpdateEq } = workerDb({
      jobs: [job({ channel: 'push' })],
      settings: [{ user_id: 'user-1', notify_push: true }],
      subscriptions: [{ channel: 'mobile_push', provider: 'apns', endpoint: 'a'.repeat(64), p256dh: null, auth: null }],
      settleStatus: 'failed',
    })
    const deliverPush = vi.fn(async () => ({
      success: false,
      provider_message_id: null,
      error: 'BadDeviceToken',
      disable_subscription: true,
      permanent: true,
      error_code: 'APNS_BAD_DEVICE_TOKEN',
    }))
    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })

    expect(subscriptionUpdate).toHaveBeenCalledWith({ enabled: false })
    expect(subscriptionUpdateEq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(subscriptionUpdateEq).toHaveBeenCalledWith('endpoint', 'a'.repeat(64))
    expect(rpc).toHaveBeenCalledWith('complete_notification_job', expect.objectContaining({
      p_success: false,
      p_retryable: false,
      p_error_code: 'PUSH_TOKEN_RETIRED',
      p_error_message: 'APNS_BAD_DEVICE_TOKEN: BadDeviceToken (subscription disabled)',
    }))
  })

  it('TC-NTF011-15: still retries when another device failed transiently', async () => {
    const { db, rpc } = workerDb({
      jobs: [job({ channel: 'push' })],
      settings: [{ user_id: 'user-1', notify_push: true }],
      subscriptions: [
        { channel: 'mobile_push', provider: 'apns', endpoint: 'a'.repeat(64), p256dh: null, auth: null },
        { channel: 'mobile_push', provider: 'fcm', endpoint: 'fcm-live-token-1234', p256dh: null, auth: null },
      ],
      settleStatus: 'retry',
    })
    const deliverPush = vi.fn()
      .mockResolvedValueOnce({ success: false, provider_message_id: null, error: 'Unregistered', disable_subscription: true, permanent: true, error_code: 'APNS_UNREGISTERED' })
      .mockResolvedValueOnce({ success: false, provider_message_id: null, error: 'provider timeout', disable_subscription: false })
    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })

    expect(rpc).toHaveBeenCalledWith('complete_notification_job', expect.objectContaining({
      p_retryable: true,
      p_error_code: 'PUSH_PROVIDER_RETRYING',
    }))
  })

  it('TC-NOTIF-WORKER-03: defers quiet-hour work once to the policy end', async () => {
    const { db, rpc } = workerDb({
      jobs: [job({ channel: 'push' })],
      settings: [{
        user_id: 'user-1',
        quiet_hours_enabled: true,
        quiet_hours_start: '14:00',
        quiet_hours_end: '16:00',
        timezone: 'UTC',
      }],
    })
    const result = await dispatchDueNotifications({ db, now: NOW })

    expect(result).toMatchObject({ deferred: 1, sent: 0 })
    expect(rpc).toHaveBeenCalledWith('defer_notification_job', expect.objectContaining({
      p_available_at: '2026-03-16T16:00:00.000Z',
    }))
    expect(rpc).not.toHaveBeenCalledWith('complete_notification_job', expect.anything())
  })

  it('TC-NOTIF-WORKER-04: never invokes a channel after an edit invalidates the claim', async () => {
    const { db, rpc } = workerDb({ jobs: [job({ channel: 'push' })], claimCurrent: false })
    const deliverPush = vi.fn()
    const result = await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })

    expect(result).toMatchObject({ processed: 1, obsolete: 1, sent: 0 })
    expect(deliverPush).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalledWith('complete_notification_job', expect.anything())
  })

  it('TC-NOTIF-WORKER-05: forwards a social deep link unchanged to native push delivery', async () => {
    const deepLink = 'scholarcal://invitations/11111111-1111-4111-8111-111111111111'
    const { db } = workerDb({
      jobs: [job({
        entity_type: 'calendar_invitation',
        channel: 'push',
        payload: {
          invitation_id: '11111111-1111-4111-8111-111111111111',
          deep_link: deepLink,
        },
      })],
      settings: [{ user_id: 'user-1', notify_push: true }],
      subscriptions: [{
        channel: 'mobile_push',
        provider: 'apns',
        endpoint: 'native-device-token',
        p256dh: null,
        auth: null,
      }],
    })
    const deliverPush = vi.fn(async () => ({
      success: true,
      provider_message_id: 'push-1',
      error: null,
      disable_subscription: false,
    }))

    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })

    expect(deliverPush).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'apns', endpoint: 'native-device-token' }),
      expect.objectContaining({
        data: expect.objectContaining({
          invitation_id: '11111111-1111-4111-8111-111111111111',
          deep_link: deepLink,
          notification_job_id: 'queue-1',
        }),
      }),
    )
  })

  it('TC-ORG-002-N01: delivers an organization invite push with its Settings links', async () => {
    const payload = {
      kind: 'organization_invite',
      organization_id: '22222222-2222-4222-8222-222222222222',
      url: '/settings?tab=organizations',
      deep_link: 'scholarcal://settings/organizations',
    }
    const { db, rpc } = workerDb({
      jobs: [job({ entity_type: 'organization', channel: 'push', title: 'Organization invitation', payload })],
      settings: [{ user_id: 'user-1', notify_push: true }],
      subscriptions: [{ channel: 'mobile_push', provider: 'apns', endpoint: 'native-device-token', p256dh: null, auth: null }],
    })
    const deliverPush = vi.fn(async () => ({ success: true, provider_message_id: 'push-1', error: null, disable_subscription: false }))

    const result = await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })

    expect(result).toMatchObject({ sent: 1, failed: 0 })
    expect(deliverPush).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'apns' }),
      expect.objectContaining({ title: 'Organization invitation', data: expect.objectContaining(payload) }),
    )
    expect(rpc).toHaveBeenCalledWith('complete_notification_job', expect.objectContaining({ p_success: true }))
  })

  it('TC-NOTIF-WORKER-06: a channel switched off after enqueue is never delivered', async () => {
    const { db, rpc } = workerDb({
      jobs: [job({ channel: 'push' })],
      settings: [{ user_id: 'user-1', notify_push: false }],
      settleStatus: 'dead_letter',
    })
    const deliverPush = vi.fn()

    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverPush } })

    expect(deliverPush).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledWith('complete_notification_job', expect.objectContaining({
      p_success: false,
      p_retryable: false,
      p_error_code: 'NOTIFICATION_CHANNEL_DISABLED',
    }))
  })

  it('TC-NOTIF-WORKER-07: synced-event reminders switched off after enqueue are suppressed', async () => {
    const { db, rpc } = workerDb({
      jobs: [job({ payload: { event_id: 'event-1', source: 'google' } })],
      settings: [{ user_id: 'user-1', notify_in_app: true, synced_event_reminders: false }],
      settleStatus: 'dead_letter',
    })

    await dispatchDueNotifications({ db, now: NOW })

    expect(rpc).toHaveBeenCalledWith('complete_notification_job', expect.objectContaining({
      p_success: false,
      p_error_code: 'SYNCED_EVENT_REMINDERS_DISABLED',
    }))
  })

  it('ORG-013: a transactional payload cannot override disabled email for other queue jobs', async () => {
    const { db } = workerDb({
      jobs: [job({ channel: 'email', payload: { transactional: true, kind: 'organization_invite' } })],
      settings: [{ user_id: 'user-1', notify_email: false }],
    })
    const deliverEmail = vi.fn()
    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverEmail } })
    expect(deliverEmail).not.toHaveBeenCalled()
  })

  it('TC-NOTIF-WORKER-08: includes the logged-out response link in email delivery', async () => {
    const url = 'https://scholarcal.com/i/opaque-token'
    const { db } = workerDb({
      jobs: [job({ channel: 'email', body: 'Ada invited you', payload: { url } })],
      settings: [{ user_id: 'user-1', notify_email: true }],
    })
    const deliverEmail = vi.fn(async () => ({ success: true, provider: 'google' as const }))
    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverEmail } })
    expect(deliverEmail).toHaveBeenCalledWith(db, 'user-1', expect.objectContaining({
      body: `Ada invited you\n\nRespond: ${url}`,
    }))
  })

  it('TC-NOTIF-WORKER-09: protects the response link in consented SMS delivery', async () => {
    const url = 'https://scholarcal.com/i/opaque-token'
    const { db } = workerDb({
      jobs: [job({ channel: 'sms', body: 'Ada invited you', payload: { url } })],
      settings: [{
        user_id: 'user-1',
        notify_sms: true,
        phone_number: '+16507194643',
        phone_verified_at: '2026-08-01T00:00:00Z',
        sms_opt_out_at: null,
        sms_opt_in_at: '2026-08-01T00:00:00Z',
      }],
    })
    const deliverSms = vi.fn(async () => ({ success: true, provider_message_id: 'SM123', error: null }))
    await dispatchDueNotifications({ db, now: NOW, dependencies: { deliverSms } })
    expect(deliverSms).toHaveBeenCalledWith('+16507194643', expect.stringContaining(url))
  })
})
