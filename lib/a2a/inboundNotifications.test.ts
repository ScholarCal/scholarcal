import { afterEach, describe, expect, it, vi } from 'vitest'
import { receiveInboundSkillRequest, type PairedRecipient } from './inbound'
import { ScheduleMeetingHandler } from './skillHandlers/scheduleMeetingHandler'

const recipient: PairedRecipient = {
  userId: '11111111-1111-4111-8111-111111111111',
  localDid: 'did:local',
  peerDid: 'did:peer',
  pairId: '22222222-2222-4222-8222-222222222222',
  peerProxyOrigin: 'https://peer.example',
  peerContactEmail: 'alice@example.com',
  peerHumanName: 'Alice',
}

describe('inbound A2A mobile notifications', () => {
  afterEach(() => vi.restoreAllMocks())

  it('uses the durable inbound request UUID for a push-only proposal deep link', async () => {
    vi.spyOn(ScheduleMeetingHandler.prototype, 'handle').mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333',
      contextId: 'message-1',
      kind: 'task',
      status: { state: 'input-required', timestamp: '2026-07-23T01:00:00.000Z' },
    })

    const inboundQuery: any = {}
    inboundQuery.select = vi.fn(() => inboundQuery)
    inboundQuery.eq = vi.fn(() => inboundQuery)
    inboundQuery.maybeSingle = vi.fn().mockResolvedValue({
      data: { id: '44444444-4444-4444-8444-444444444444' },
      error: null,
    })
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const db: any = {
      from: vi.fn((table: string) => (
        table === 'a2a_inbound_requests' ? inboundQuery : { upsert }
      )),
    }

    await receiveInboundSkillRequest({
      db,
      recipient,
      messageId: 'message-1',
      request: {
        skill: 'schedule_meeting',
        title: 'Anniversary dinner',
        durationMinutes: 90,
        proposedTimes: [{
          start: '2026-07-25T18:00:00.000Z',
          end: '2026-07-25T19:30:00.000Z',
        }],
        timezone: 'America/Jamaica',
      },
    })

    // ScheduleMeetingHandler writes its own in-app 'booking' row, so this path
    // must not add a second one. Settings were unreadable here, so the
    // remaining default is push only.
    expect(upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel))
      .toEqual(['push'])
    expect(upsert).toHaveBeenCalledWith([
      expect.objectContaining({
        entity_type: 'agent_message',
        body: expect.stringContaining('6:00–7:30 PM UTC'),
        entity_id: '44444444-4444-4444-8444-444444444444',
        channel: 'push',
        payload: expect.objectContaining({
          source: 'external_a2a',
          agent_message_id: '44444444-4444-4444-8444-444444444444',
        }),
      }),
    ], {
      ignoreDuplicates: true,
      onConflict: 'idempotency_key',
    })
  })
})

describe('inbound A2A delivery follows the recipient\'s own settings (AGT-NTF-04)', () => {
  afterEach(() => vi.restoreAllMocks())

  function dbWith(settings: Record<string, unknown> | null) {
    vi.spyOn(ScheduleMeetingHandler.prototype, 'handle').mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333',
      contextId: 'message-1',
      kind: 'task',
      status: { state: 'input-required', timestamp: '2026-07-23T01:00:00.000Z' },
    })
    const inboundQuery: any = {}
    inboundQuery.select = vi.fn(() => inboundQuery)
    inboundQuery.eq = vi.fn(() => inboundQuery)
    inboundQuery.maybeSingle = vi.fn().mockResolvedValue({ data: { id: '44444444-4444-4444-8444-444444444444' }, error: null })
    const settingsQuery: any = {}
    settingsQuery.select = vi.fn(() => settingsQuery)
    settingsQuery.eq = vi.fn(() => settingsQuery)
    settingsQuery.maybeSingle = vi.fn().mockResolvedValue({ data: settings, error: null })
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const countQuery: any = {}
    countQuery.select = vi.fn(() => countQuery)
    countQuery.eq = vi.fn(() => countQuery)
    countQuery.gte = vi.fn(async () => ({ count: 0, error: null }))
    const db: any = {
      from: vi.fn((table: string) => (
        table === 'a2a_inbound_requests' ? inboundQuery
          : table === 'user_settings' ? settingsQuery
            : { upsert, select: countQuery.select }
      )),
    }
    return { db, upsert }
  }

  const proposal = {
    skill: 'schedule_meeting' as const,
    title: 'Coffee',
    durationMinutes: 30,
    proposedTimes: [{ start: '2026-07-25T18:00:00.000Z', end: '2026-07-25T18:30:00.000Z' }],
    timezone: 'America/New_York',
  }

  it('emails and texts a recipient who turned those channels on, without a duplicate in-app row', async () => {
    const { db, upsert } = dbWith({
      timezone: 'America/New_York',
      notify_in_app: true, notify_push: true, notify_email: true, notify_sms: true,
      phone_number: '+16505550100', phone_verified_at: '2026-08-01T00:00:00Z', sms_opt_out_at: null,
    })
    await receiveInboundSkillRequest({ db, recipient, messageId: 'message-1', request: proposal })
    expect(upsert.mock.calls[0][0][0].body).toContain('2:00–2:30 PM')
    expect(upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel)).toEqual(['push', 'email', 'sms'])
  })

  it('IOS-023 NTF-024 selects the ranked peer counter from this round and the owned meeting title', async () => {
    const { db, upsert } = dbWith({ notify_push: true, timezone: 'America/New_York' })
    const select = (data: unknown) => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data }) }
      return query
    }
    const from = db.from
    const times = [proposal.proposedTimes[0], { start: '2026-07-25T19:00:00Z', end: '2026-07-25T19:30:00Z' }]
    const row = { proposed_by_agent_id: recipient.peerDid, rank: 0, status: 'proposed' }
    db.from = (table: string) => {
      if (table === 'a2a_inbound_requests') return select({ id: 'request', negotiation_id: 'booking' })
      if (table === 'agent_booking_negotiations') return select({ title: 'Coffee', agent_booking_candidates: [
        { ...row, start_time: times[0].start, end_time: times[0].end, status: 'rejected' },
        { ...row, start_time: '2026-07-25T12:00:00Z', end_time: '2026-07-25T12:30:00Z' },
        { ...row, start_time: times[1].start, end_time: times[1].end },
      ] })
      return from(table)
    }
    vi.spyOn((await import('./skillHandlers/rescheduleHandler')).RescheduleHandler.prototype, 'handle').mockResolvedValue({
      id: 't', contextId: 'm', kind: 'task', status: { state: 'input-required', timestamp: '2026-07-23T01:00:00.000Z' },
    })
    await receiveInboundSkillRequest({ db, recipient, messageId: 'message-3', request: {
      skill: 'reschedule', proposedTimes: times, negotiationId: 'booking', timezone: 'UTC',
    } })
    const push = upsert.mock.calls[0][0][0]
    expect(push.body).toContain('3:00–3:30 PM')
    expect(push.body).toContain('Coffee')
    expect(push.payload).toMatchObject({ decision: 'counter', proposal_start: times[1].start, proposal_end: times[1].end })
  })

  it('a delegated task keeps its push (no email/SMS); a counter-proposal can text a consenting recipient', async () => {
    const everything = {
      notify_in_app: true, notify_push: true, notify_email: true, notify_sms: true,
      phone_number: '+16505550100', phone_verified_at: '2026-08-01T00:00:00Z', sms_opt_out_at: null,
    }
    const delegated = dbWith(everything)
    vi.spyOn((await import('./skillHandlers/delegateTaskHandler')).DelegateTaskHandler.prototype, 'handle').mockResolvedValue({
      id: 't', contextId: 'm', kind: 'task', status: { state: 'submitted', timestamp: '2026-07-23T01:00:00.000Z' },
    } as any)
    await receiveInboundSkillRequest({ db: delegated.db, recipient, messageId: 'message-2', request: { skill: 'delegate_task', title: 'Draft agenda' } as any })
    expect(delegated.upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel)).toEqual(['push'])

    const counter = dbWith(everything)
    vi.spyOn((await import('./skillHandlers/rescheduleHandler')).RescheduleHandler.prototype, 'handle').mockResolvedValue({
      id: 't', contextId: 'm', kind: 'task', status: { state: 'submitted', timestamp: '2026-07-23T01:00:00.000Z' },
    } as any)
    await receiveInboundSkillRequest({ db: counter.db, recipient, messageId: 'message-3', request: { skill: 'reschedule' } as any })
    expect(counter.upsert.mock.calls[0][0].map((row: { channel: string }) => row.channel)).toEqual(['push', 'email', 'sms'])
  })

  it('sends nothing outside the app to a recipient who opted out of push, email and SMS', async () => {
    const { db, upsert } = dbWith({
      notify_in_app: true, notify_push: false, notify_email: false, notify_sms: false,
      phone_number: null, phone_verified_at: null, sms_opt_out_at: null,
    })
    await receiveInboundSkillRequest({ db, recipient, messageId: 'message-1', request: proposal })
    expect(upsert).not.toHaveBeenCalled()
  })
})
