import { applePushPayload } from '../../supabase/functions/_shared/pushPresentation'
import { describe, expect, it, vi } from 'vitest'
import {
  buildPushPayload,
  enqueueContactNotification,
} from './contactNotifications'

/** Queue double that also answers the per-recipient email/SMS budget count. */
function queueDb(sentInWindow: number | { error: string } = 0) {
  const upsert = vi.fn().mockResolvedValue({ error: null })
  const countQuery: any = {}
  countQuery.select = vi.fn(() => countQuery)
  countQuery.eq = vi.fn(() => countQuery)
  countQuery.gte = vi.fn(async () => (typeof sentInWindow === 'number'
    ? { count: sentInWindow, error: null }
    : { count: null, error: { message: sentInWindow.error } }))
  const db = { from: vi.fn(() => ({ upsert, select: countQuery.select })) }
  return { db, upsert, countQuery }
}

const OPTED_IN_RECIPIENT = {
  notify_in_app: true,
  notify_push: true,
  notify_email: true,
  notify_sms: true,
  phone_number: '+16505550100',
  phone_verified_at: '2026-08-01T00:00:00Z',
  sms_opt_out_at: null,
}

const notification = {
  type: 'contact_request_received' as const,
  target: {
    userId: '11111111-1111-4111-8111-111111111111',
    entityId: '22222222-2222-4222-8222-222222222222',
  },
  peerName: 'Alice',
}

describe('contact and agent notification payloads', () => {
  it('builds a minimal contact-request deep link with compatibility identifiers', () => {
    expect(buildPushPayload(notification)).toEqual({
      title: 'New contact request',
      body: 'Alice wants to connect',
      data: {
        kind: 'contact_request_received',
        request_id: notification.target.entityId,
        contact_request_id: notification.target.entityId,
        deep_link: `scholarcal://contacts/${notification.target.entityId}`,
      },
    })
  })

  it('enqueues one in-app and one push job with normalized entity types', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const db = { from: vi.fn(() => ({ upsert })) }

    await enqueueContactNotification(notification, db)

    expect(db.from).toHaveBeenCalledWith('notification_queue')
    expect(upsert).toHaveBeenCalledWith([
      expect.objectContaining({
        user_id: notification.target.userId,
        entity_type: 'contact_request',
        entity_id: notification.target.entityId,
        channel: 'in_app',
      }),
      expect.objectContaining({
        user_id: notification.target.userId,
        entity_type: 'contact_request',
        entity_id: notification.target.entityId,
        channel: 'push',
      }),
    ], {
      ignoreDuplicates: true,
      onConflict: 'idempotency_key',
    })
  })

  it('can enqueue only push when an existing handler already owns the in-app record', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const db = { from: vi.fn(() => ({ upsert })) }

    await enqueueContactNotification({
      type: 'a2a_scheduling_update',
      target: notification.target,
      peerName: 'Bob',
      detail: 'counter-proposed new times',
      channels: ['push'],
      source: 'external_a2a',
    }, db)

    expect(upsert.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        entity_type: 'agent_message',
        channel: 'push',
        payload: expect.objectContaining({
          agent_message_id: notification.target.entityId,
          source: 'external_a2a',
        }),
      }),
    ])
  })

  it('TC-CN-01: puts a logged-out RSVP link in invitation delivery payloads', () => {
    expect(buildPushPayload({
      type: 'calendar_invitation_received',
      target: notification.target,
      peerName: 'Ada',
      detail: 'Research sync',
      actionUrl: 'https://scholarcal.com/i/opaque-token',
    })).toEqual({
      title: 'Event invitation',
      body: 'Ada invited you to Research sync',
      data: {
        kind: 'calendar_invitation_received',
        invitation_id: notification.target.entityId,
        deep_link: `scholarcal://invitations/${notification.target.entityId}`,
        url: 'https://scholarcal.com/i/opaque-token',
      },
    })
  })

  it('reaches an owner who has no mobile app by email and SMS', async () => {
    // The Hanna case: a meeting proposal arrived, the owner is on the web, and
    // push-only delivery meant nobody ever told her.
    const { db, upsert } = queueDb()

    await enqueueContactNotification({
      type: 'a2a_meeting_proposal',
      target: notification.target,
      peerName: 'Ethan',
      detail: 'FaceTime with Hanna',
      source: 'external_a2a',
      recipient: {
        notify_in_app: true,
        notify_push: false,
        notify_email: true,
        notify_sms: true,
        phone_number: '+16507194643',
        phone_verified_at: '2026-08-01T00:00:00Z',
        sms_opt_out_at: null,
      },
    }, db)

    expect(upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel))
      .toEqual(['in_app', 'email', 'sms'])
  })

  it('withholds SMS from an unverified number while still sending everything else', async () => {
    const { db, upsert } = queueDb()

    await enqueueContactNotification({
      type: 'a2a_meeting_proposal',
      target: notification.target,
      peerName: 'Ethan',
      detail: 'FaceTime with Hanna',
      recipient: {
        notify_in_app: true,
        notify_push: true,
        notify_email: true,
        notify_sms: true,
        phone_number: '+16507194643',
        phone_verified_at: null,
        sms_opt_out_at: null,
      },
    }, db)

    const channels = upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel)
    expect(channels).toEqual(['in_app', 'push', 'email'])
    expect(channels).not.toContain('sms')
  })

  it('keeps the historical in-app + push default for callers that pass no settings', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const db = { from: vi.fn(() => ({ upsert })) }

    await enqueueContactNotification({
      type: 'a2a_meeting_proposal',
      target: notification.target,
      peerName: 'Ethan',
    }, db)

    expect(upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel))
      .toEqual(['in_app', 'push'])
  })

  describe('agent-to-agent delivery fan-out (owner-approved email/SMS, AGT-NTF-01..04)', () => {
    const proposal = {
      type: 'a2a_meeting_proposal' as const,
      target: notification.target,
      peerName: 'Ethan',
      detail: 'Coffee',
    }
    const channelsOf = (upsert: ReturnType<typeof vi.fn>) =>
      upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel)

    it('AGT-NTF-01: a recipient who opted out of email and SMS gets neither, even when the caller excludes in-app', async () => {
      const { db, upsert } = queueDb()
      await enqueueContactNotification({
        ...proposal,
        recipient: { ...OPTED_IN_RECIPIENT, notify_email: false, notify_sms: false, notify_push: false },
        excludeChannels: ['in_app'],
      }, db)
      // Nothing left to send: in-app is owned by the caller, everything else is off.
      expect(upsert).not.toHaveBeenCalled()
    })

    it('AGT-NTF-01: SMS opt-out (STOP) blocks SMS even with notify_sms on', async () => {
      const { db, upsert } = queueDb()
      await enqueueContactNotification({
        ...proposal,
        recipient: { ...OPTED_IN_RECIPIENT, sms_opt_out_at: '2026-09-01T00:00:00Z' },
      }, db)
      expect(channelsOf(upsert)).toEqual(['in_app', 'push', 'email'])
    })

    it('AGT-NTF-02: one update is one job per channel, with a stable idempotency key per channel', async () => {
      const { db, upsert } = queueDb()
      await enqueueContactNotification({ ...proposal, recipient: OPTED_IN_RECIPIENT }, db)
      await enqueueContactNotification({ ...proposal, recipient: OPTED_IN_RECIPIENT }, db)
      const first = upsert.mock.calls[0][0].map((row: { idempotency_key: string }) => row.idempotency_key)
      const second = upsert.mock.calls[1][0].map((row: { idempotency_key: string }) => row.idempotency_key)
      expect(new Set(first).size).toBe(first.length)
      expect(second).toEqual(first)
      expect(upsert.mock.calls[0][1]).toEqual({ onConflict: 'idempotency_key', ignoreDuplicates: true })
    })

    it('AGT-NTF-03: drops email and SMS once the recipient\'s hourly agent budget is spent, keeping in-app and push', async () => {
      const { db, upsert, countQuery } = queueDb(5)
      await enqueueContactNotification({ ...proposal, recipient: OPTED_IN_RECIPIENT }, db)
      expect(channelsOf(upsert)).toEqual(['in_app', 'push'])
      expect(countQuery.eq).toHaveBeenCalledWith('user_id', notification.target.userId)
      expect(countQuery.eq).toHaveBeenCalledWith('entity_type', 'agent_message')
    })

    it('AGT-NTF-03: fails closed for email and SMS when the budget cannot be read', async () => {
      const { db, upsert } = queueDb({ error: 'count failed' })
      await enqueueContactNotification({ ...proposal, recipient: OPTED_IN_RECIPIENT }, db)
      expect(channelsOf(upsert)).toEqual(['in_app', 'push'])
    })

    it('AGT-NTF-03: contact (non-agent) notifications are not counted against the agent budget', async () => {
      const { db, upsert, countQuery } = queueDb(99)
      await enqueueContactNotification({ ...notification, recipient: OPTED_IN_RECIPIENT }, db)
      expect(countQuery.select).not.toHaveBeenCalled()
      expect(channelsOf(upsert)).toContain('email')
    })
  })

  it('surfaces queue failures so the caller can log delivery degradation', async () => {
    const db = {
      from: vi.fn(() => ({
        upsert: vi.fn().mockResolvedValue({ error: { message: 'queue unavailable' } }),
      })),
    }
    await expect(enqueueContactNotification(notification, db)).rejects.toThrow('queue unavailable')
  })
})

describe('IOS-023 NTF-024 meeting actions', () => {
  const first = { start: '2026-12-15T20:00:00Z', end: '2026-12-15T20:30:00Z' }
  const meeting = {
    ...notification, type: 'a2a_meeting_proposal', detail: 'Planning',
    recipient: { ...OPTED_IN_RECIPIENT, timezone: 'America/New_York' },
    proposal: { times: [first] },
  } as const

  it('binds Accept to the displayed time and preserves normal interruption level', () => {
    const push = buildPushPayload(meeting)
    expect(push.body).toContain('Tue Dec 15, 3:00–3:30 PM')
    expect(push.body).toContain('Planning')
    expect(push.body).toContain('Hold or swipe down')
    expect(push.data).toMatchObject({ proposal_start: first.start, proposal_end: first.end })
    expect(applePushPayload(push).aps).toMatchObject({ category: 'SCHOLARCAL_PROPOSAL', 'interruption-level': 'active' })
  })

  it('keeps the same counter interval in the bell and push without changing other channels', async () => {
    const { db, upsert } = queueDb()
    await enqueueContactNotification({ ...meeting, type: 'a2a_scheduling_update', decision: 'counter', channels: ['push', 'in_app', 'email'],
      detail: 'counter-proposed new times', proposal: { title: 'Planning', times: [first,
        { start: '2026-12-16T20:00:00Z', end: '2026-12-16T20:30:00Z' },
        { start: '2026-12-17T20:00:00Z', end: '2026-12-17T20:30:00Z' }] },
    }, db)
    const [push, bell, email] = upsert.mock.calls[0][0]
    expect(push.body).toContain('or 2 more times')
    expect(push.body).toContain('Planning')
    expect(applePushPayload({ ...push, data: push.payload }).aps.category).toBe('SCHOLARCAL_PROPOSAL')
    expect(bell.payload).toEqual(push.payload)
    expect(bell.payload).toMatchObject({ decision: 'counter', proposal_start: first.start, proposal_end: first.end })
    expect(bell.body).not.toContain('Hold')
    expect(email.body).toContain('counter-proposed new times')
    expect(email.body).not.toContain('Hold')
    expect(email.payload).not.toHaveProperty('proposal_start')
  })

  it('falls back to review for missing times and labels a UTC fallback', () => {
    const push = buildPushPayload({ ...meeting, proposal: { times: [] } })
    expect(push.body).toBe('Proposed: Planning')
    expect(applePushPayload(push).aps.category).toBe('SCHOLARCAL_PROPOSAL')
    expect(push.data).not.toHaveProperty('proposal_start')
    expect(push.data).not.toHaveProperty('proposal_end')
    expect(buildPushPayload({ ...meeting, recipient: { ...meeting.recipient, timezone: 'bad' } }).body).toContain('UTC')
  })

  it('skips unusable times and includes both ends of the first usable offer', () => {
    const push = buildPushPayload({ ...meeting, proposal: { times: [
      { start: 'invalid', end: first.end }, { start: first.end, end: first.start }, first,
    ] } })
    expect(push.data).toMatchObject({ proposal_start: first.start, proposal_end: first.end })
    expect(push.body).not.toContain('more time')
  })
})
