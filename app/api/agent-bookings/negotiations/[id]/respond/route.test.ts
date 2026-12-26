// This route is the one call in the A2A negotiation system that actually
// writes real calendar events for both participants (via mirrorPairedResponse
// -> ensureNegotiatedEvent), and it had zero test coverage. The mock-chain
// style used by the sibling negotiation-route tests does not scale to this
// route's ~8 distinct tables and two Supabase clients (RLS + admin, the
// latter constructed fresh inside a helper the route doesn't expose), so this
// file drives a small in-memory fake Postgrest client instead and asserts on
// its resulting rows directly.
import { pairedFixture } from '@/lib/a2a/pairedMoveFixture'
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any>
type Filter = { col: string; val: any; op: 'eq' | 'contains' }

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every(({ col, val, op }) => {
    if (op === 'contains') {
      const current = row[col] ?? {}
      return Object.entries(val as Record<string, unknown>).every(([key, value]) => current[key] === value)
    }
    return row[col] === val
  })
}

function createFakeDb(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = {}
  for (const [table, rows] of Object.entries(seed)) tables[table] = rows.map((row) => ({ ...row }))
  let nextId = 1

  function builder(table: string) {
    tables[table] ??= []
    const filters: Filter[] = []
    let mode: 'select' | 'insert' | 'update' | 'upsert' = 'select'
    let payload: Row | null = null
    let conflictCol: string | null = null

    function resolve(): { data: Row[]; error: { message: string } | null } {
      const rows = tables[table]
      if (mode === 'insert') {
        const inserted = { id: `generated-${nextId++}`, ...payload }
        rows.push(inserted)
        return { data: [inserted], error: null }
      }
      if (mode === 'upsert') {
        const existing = conflictCol ? rows.find((row) => row[conflictCol as string] === (payload as Row)[conflictCol as string]) : undefined
        if (existing) {
          Object.assign(existing, payload)
          return { data: [existing], error: null }
        }
        const inserted = { id: `generated-${nextId++}`, ...payload }
        rows.push(inserted)
        return { data: [inserted], error: null }
      }
      const matched = rows.filter((row) => matches(row, filters))
      if (mode === 'update') {
        matched.forEach((row) => Object.assign(row, payload))
      }
      return { data: matched, error: null }
    }

    const api: any = {
      select() { return api },
      eq(col: string, val: unknown) { filters.push({ col, val, op: 'eq' }); return api },
      contains(col: string, val: unknown) { filters.push({ col, val, op: 'contains' }); return api },
      insert(row: Row) { mode = 'insert'; payload = row; return api },
      update(patch: Row) { mode = 'update'; payload = patch; return api },
      upsert(row: Row, options?: { onConflict?: string }) {
        mode = 'upsert'; payload = row; conflictCol = options?.onConflict ?? null; return api
      },
      maybeSingle() {
        const { data, error } = resolve()
        return Promise.resolve({ data: data[0] ?? null, error })
      },
      single() {
        const { data, error } = resolve()
        if (!data[0]) return Promise.resolve({ data: null, error: error ?? { message: 'Row not found' } })
        return Promise.resolve({ data: data[0], error: null })
      },
      then(onFulfilled: (value: { data: Row[]; error: { message: string } | null }) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve(resolve()).then(onFulfilled, onRejected)
      },
    }
    return api
  }

  return { from: (table: string) => builder(table), tables }
}

const { createClientMock, createAdminClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  createAdminClientMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: createClientMock }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }))

const { syncReminders, propagateReplicas } = vi.hoisted(() => ({
  syncReminders: vi.fn(async () => undefined),
  propagateReplicas: vi.fn(async () => []),
}))
vi.mock('@/lib/notifications/reminderQueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/reminderQueue')>()),
  syncEventReminderQueue: syncReminders,
}))
vi.mock('@/lib/scheduling/providerDestinations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/scheduling/providerDestinations')>()),
  propagateProviderReplicaMutation: propagateReplicas,
}))

import { executeUpdateEvent } from '@/lib/workflows/executors'
import { confirmPairedRestore, requestPairedMove } from '@/lib/a2a/pairedMove'
import { POST } from './route'

function request(body: unknown) {
  return new Request('http://localhost/api/agent-bookings/negotiations/neg-recipient/respond', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

describe('POST /api/agent-bookings/negotiations/[id]/respond', () => {

  it('a stale Decline action cannot cancel an agreed meeting', async () => {
    seedAcceptScenario()
    db.tables.agent_booking_negotiations[0].status = 'agreed'
    const response = await POST(request({ decision: 'decline' }), { params: { id: 'neg-recipient' } })
    expect(response.status).toBe(409)
    expect(db.tables.agent_booking_negotiations[0].status).toBe('agreed')
  })

  let db: ReturnType<typeof createFakeDb>

  beforeEach(() => {
    vi.clearAllMocks()
  })

  function seedAcceptScenario() {
    db = createFakeDb({
      agent_booking_negotiations: [
        {
          id: 'neg-recipient', owner_user_id: 'user-recipient', host_agent_id: 'recipient-did',
          guest_agent_id: 'organizer-did', title: 'Sync up', status: 'proposed', metadata: {},
        },
        {
          id: 'neg-organizer', owner_user_id: 'user-organizer', host_agent_id: 'organizer-did',
          guest_agent_id: 'recipient-did', title: 'Sync up', status: 'proposed', metadata: {},
        },
      ],
      agent_booking_candidates: [
        {
          id: '11111111-1111-1111-1111-111111111111', negotiation_id: 'neg-recipient', start_time: '2026-10-01T15:00:00.000Z',
          end_time: '2026-10-01T15:30:00.000Z', timezone: 'UTC', status: 'proposed', rank: 0,
        },
      ],
      a2a_inbound_requests: [
        {
          id: 'inbound-1', user_id: 'user-recipient', local_did: 'recipient-did', peer_did: 'organizer-did',
          negotiation_id: 'neg-recipient', skill: 'schedule_meeting', task_state: 'input-required',
        },
      ],
      a2a_outbound_tasks: [
        {
          id: 'task-1', user_id: 'user-organizer', negotiation_id: 'neg-organizer', remote_task_id: 'neg-recipient',
          local_did: 'organizer-did', peer_did: 'recipient-did', status: 'submitted', response: {},
        },
      ],
    })
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-recipient' } }, error: null })) },
      from: db.from,
    })
    createAdminClientMock.mockReturnValue({ from: db.from })
    return db
  }

  it.each(['off', 'shadow', 'on'])('AST-8833 keeps the accepted night instant on both calendars in %s', async mode => {
    vi.stubEnv('SCHEDULING_SOLVER_MODE', mode)
    try {
      seedAcceptScenario()
      const slot = { start_time: '2026-12-21T04:30:00.000Z', end_time: '2026-12-21T05:30:00.000Z' }
      const candidate = db.tables.agent_booking_candidates[0]
      Object.assign(candidate, slot, { timezone: 'America/New_York' })
      const response = await POST(request({ decision: 'accept', candidateId: candidate.id }), { params: { id: 'neg-recipient' } })
      expect(response.status).toBe(200)
      expect(db.tables.user_events).toMatchObject([slot, slot])
    } finally { vi.unstubAllEnvs() }
  })

  it('accepting creates a real calendar event for both the responder and the organizer', async () => {
    seedAcceptScenario()

    const response = await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json).toMatchObject({ success: true, code: 'MEETING_ACCEPTED', status: 'agreed' })

    const events = db.tables.user_events ?? []
    const recipientEvent = events.find((row) => row.user_id === 'user-recipient')
    const organizerEvent = events.find((row) => row.user_id === 'user-organizer')
    expect(recipientEvent).toMatchObject({ start_time: '2026-10-01T15:00:00.000Z', end_time: '2026-10-01T15:30:00.000Z', status: 'confirmed', source: 'negotiation' })
    expect(organizerEvent).toMatchObject({ start_time: '2026-10-01T15:00:00.000Z', end_time: '2026-10-01T15:30:00.000Z', status: 'confirmed', source: 'negotiation' })
    // Idempotent per task, not per user — a retried response must not double-book either side.
    expect(recipientEvent?.last_command_id).toBe('a2a-negotiation:task-1:user:user-recipient')
    expect(organizerEvent?.last_command_id).toBe('a2a-negotiation:task-1:user:user-organizer')
  })

  describe('paired moves', () => {
    let fixture: Awaited<ReturnType<typeof pairedFixture>>
    beforeAll(async () => { fixture = await pairedFixture() }, 30000)
    afterAll(async () => { await fixture?.pg.close() })

    it.each([
      ['organizer', 'recipient', 'accept'], ['recipient', 'organizer', 'accept'],
      ['organizer', 'recipient', 'decline'], ['recipient', 'organizer', 'decline'],
      ...['manual', 'auto'].flatMap(action => [
        ['organizer', 'recipient', 'decline', action], ['recipient', 'organizer', 'decline', action],
      ]),
    ])('A2A-8835 %s moves while %s is offline then receives %s (%s)', async (sender, peer, decision, action) => {
      seedAcceptScenario()
      Object.assign(db, { rpc: fixture.rpc(db.tables) })
      createAdminClientMock.mockReturnValue(db)
      for (const row of db.tables.agent_booking_negotiations) row.duration_minutes = 30
      const original = db.tables.agent_booking_candidates[0]
      await POST(request({ decision: 'accept', candidateId: original.id }), { params: { id: 'neg-recipient' } })
      const [ownerEvent, peerEvent] = [sender, peer].map(name => db.tables.user_events.find(e => e.user_id === 'user-' + name)!)
      const slot = { start: '2026-12-21T04:30:00.000Z', end: '2026-12-21T05:00:00.000Z' }
      const move = () => requestPairedMove(db, ownerEvent.user_id, ownerEvent.id, 'task-1', slot, 'America/New_York')
      const result = await executeUpdateEvent(db as any, ownerEvent.user_id,
        { id: ownerEvent.id, date: '2026-12-20', start_time: '23:30', timezone: 'America/New_York' }, new Map())
      expect(result.status).toBe('completed')
      const id = db.tables.a2a_inbound_requests.find(r => r.skill === 'reschedule')!.message_id
      expect(await move()).toBe(id)
      expect(ownerEvent.start_time).toBe(slot.start)
      expect(peerEvent.start_time).toBe(original.start_time)
      expect(db.tables.a2a_inbound_requests.filter(row => row.skill === 'reschedule')).toMatchObject([{ task_state: 'input-required' }])
      const booking = db.tables.agent_booking_negotiations.find(n => n.id === 'neg-' + peer)!
      const candidate = db.tables.agent_booking_candidates.find(c => c.id === booking.metadata.pendingMove.candidateId)!
      createClientMock.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: peerEvent.user_id } } }) }, from: db.from })
      if (action) {
        db.tables.user_settings = [{ user_id: ownerEvent.user_id, schedule_over_clashes: action === 'auto' }]
        db.tables.external_events = [{ id: 'lab', user_id: ownerEvent.user_id, title: 'Lab',
          start_time: original.start_time, end_time: original.end_time }]
      }
      const respond = () => POST(request({ decision, candidateId: candidate.id }), { params: { id: booking.id } })
      expect((await respond()).status).toBe(200)
      expect((await respond()).status).toBe(200)
      if (decision === 'decline') {
        const notices = db.tables.notification_queue.filter(n => n.user_id === ownerEvent.user_id && n.payload?.decision === 'decline')
        expect(notices).toHaveLength(1)
        if (action) expect(notices[0].body).toContain('overlapping Lab')
        expect(db.tables.notification_queue.some(n => n.payload?.kind === 'paired_clash')).toBe(false)
        await expect(confirmPairedRestore(db, ownerEvent.user_id, 'task-1', 'stale')).rejects.toThrow('Stale restore')
      }
      expect(ownerEvent.status).toBe('confirmed')
      const expected = decision === 'accept' ? slot.start : original.start_time
      expect(db.tables.user_events.map(e => e.start_time)).toEqual([expected, expected])
      expect(db.tables.agent_booking_negotiations.map(n => n.status)).toEqual(['agreed', 'agreed'])
      expect(db.tables.notification_queue.every(n => n.channel === 'in_app')).toBe(true)
    })

    it.each([{ title: 'New name' }, { reminder_minutes: [10] }])('rejects a mixed paired edit %j before moving', async extra => {
      seedAcceptScenario()
      await POST(request({ decision: 'accept', candidateId: db.tables.agent_booking_candidates[0].id }), { params: { id: 'neg-recipient' } })
      const event = db.tables.user_events[0]
      const result = await executeUpdateEvent(db as any, event.user_id,
        { id: event.id, date: '2026-12-20', timezone: 'UTC', ...extra }, new Map())
      expect(result).toMatchObject({ status: 'failed', error: expect.stringContaining('separately') })
      expect(db.tables.a2a_inbound_requests.some(row => row.skill === 'reschedule')).toBe(false)
    })
  })

  function seedCoordinatedInvitation(options: { recipientEventId?: string | null } = {}) {
    seedAcceptScenario()
    db.tables.user_events = [
      { id: 'organizer-original', user_id: 'user-organizer', title: 'Sync up', start_time: '2026-09-30T09:00:00.000Z', end_time: '2026-09-30T09:30:00.000Z', status: 'confirmed', version: 3 },
      ...(options.recipientEventId ? [{ id: options.recipientEventId, user_id: 'user-recipient', title: 'Sync up', start_time: '2026-09-30T09:00:00.000Z', end_time: '2026-09-30T09:30:00.000Z', status: 'confirmed', version: 1 }] : []),
    ]
    db.tables.calendar_event_invitations = [{
      id: 'inv-1', sender_user_id: 'user-organizer', recipient_user_id: 'user-recipient', sender_event_id: 'organizer-original',
      status: 'negotiation_pending', proposed_start_time: '2026-09-30T09:00:00.000Z', proposed_end_time: '2026-09-30T09:30:00.000Z',
    }]
    db.tables.calendar_event_participants = [{
      id: 'part-1', invitation_id: 'inv-1', sender_event_id: 'organizer-original', recipient_event_id: options.recipientEventId ?? null, state: 'negotiation_pending',
    }]
    db.tables.calendar_invitation_negotiation_jobs = [{
      id: 'job-1', invitation_id: 'inv-1', participant_id: 'part-1', sender_user_id: 'user-organizer', recipient_user_id: 'user-recipient',
      reason: 'fixed_conflict', status: 'negotiating', negotiation_id: 'neg-organizer',
    }]
  }

  it('TC-INV-012-01 accepting a coordinated invitation moves the organizer’s event instead of adding a second one', async () => {
    seedCoordinatedInvitation()

    const response = await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })
    expect(response.status).toBe(200)

    const organizerEvents = db.tables.user_events.filter((row) => row.user_id === 'user-organizer')
    expect(organizerEvents).toHaveLength(1)
    expect(organizerEvents[0]).toMatchObject({ id: 'organizer-original', start_time: '2026-10-01T15:00:00.000Z', end_time: '2026-10-01T15:30:00.000Z', version: 4 })
    const recipientEvents = db.tables.user_events.filter((row) => row.user_id === 'user-recipient')
    expect(recipientEvents).toHaveLength(1)

    expect(db.tables.calendar_event_invitations[0]).toMatchObject({ status: 'accepted', proposed_start_time: '2026-10-01T15:00:00.000Z', proposed_end_time: '2026-10-01T15:30:00.000Z' })
    expect(db.tables.calendar_event_participants[0]).toMatchObject({ state: 'acknowledged', sender_event_id: 'organizer-original', recipient_event_id: recipientEvents[0].id })
    expect(db.tables.calendar_invitation_negotiation_jobs[0].status).toBe('completed')
  })

  it('TC-INV-012-02 an invitee who already has a copy gets it moved too', async () => {
    seedCoordinatedInvitation({ recipientEventId: 'recipient-copy' })

    await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })

    expect(db.tables.user_events).toHaveLength(2)
    expect(db.tables.user_events.find((row) => row.id === 'recipient-copy')).toMatchObject({ start_time: '2026-10-01T15:00:00.000Z', end_time: '2026-10-01T15:30:00.000Z' })
  })

  it('TC-INV-012-03 a cancelled original falls back to creating the agreed event', async () => {
    seedCoordinatedInvitation()
    db.tables.user_events[0].status = 'canceled'

    await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })

    const created = db.tables.user_events.find((row) => row.user_id === 'user-organizer' && row.status === 'confirmed')
    expect(created).toMatchObject({ source: 'negotiation', start_time: '2026-10-01T15:00:00.000Z' })
    expect(db.tables.user_events.find((row) => row.id === 'organizer-original')?.start_time).toBe('2026-09-30T09:00:00.000Z')
    expect(db.tables.calendar_event_participants[0].sender_event_id).toBe(created?.id)
  })

  it('TC-INV-012-04 the moved event gets its reminders replanned and its connected-calendar copies updated', async () => {
    seedCoordinatedInvitation()
    db.tables.user_events[0].reminder_schedule = [{ offset_minutes: 15 }]

    await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })

    expect(syncReminders).toHaveBeenCalledWith(expect.objectContaining({
      event: expect.objectContaining({ id: 'organizer-original', start_time: '2026-10-01T15:00:00.000Z', version: 4 }),
      previous: expect.objectContaining({ start_time: '2026-09-30T09:00:00.000Z' }),
    }))
    expect(propagateReplicas).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      userId: 'user-organizer',
      operation: 'update',
      commandId: 'invitation-coordinate:organizer-original:v4',
      event: expect.objectContaining({ start_time: '2026-10-01T15:00:00.000Z', end_time: '2026-10-01T15:30:00.000Z' }),
      reminderMinutes: [15],
    }))
  })

  it('TC-INV-012-05 an organizer event shared with other invitees is not moved; this invitee gets a separate event', async () => {
    seedCoordinatedInvitation()
    db.tables.calendar_event_invitations.push({ id: 'inv-bob', sender_user_id: 'user-organizer', recipient_user_id: 'user-bob', sender_event_id: 'organizer-original', status: 'accepted' })

    await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })

    expect(db.tables.user_events.find((row) => row.id === 'organizer-original')).toMatchObject({ start_time: '2026-09-30T09:00:00.000Z', version: 3 })
    const separate = db.tables.user_events.find((row) => row.user_id === 'user-organizer' && row.id !== 'organizer-original')
    expect(separate).toMatchObject({ start_time: '2026-10-01T15:00:00.000Z', source: 'negotiation' })
    expect(db.tables.calendar_event_participants[0].sender_event_id).toBe(separate?.id)
    expect(db.tables.calendar_event_invitations.find((row) => row.id === 'inv-1')?.sender_event_id).toBe(separate?.id)
    expect(db.tables.calendar_event_invitations.find((row) => row.id === 'inv-bob')?.status).toBe('accepted')
  })

  it('accepting mirrors the agreed status and candidate onto the organizer’s own negotiation', async () => {
    seedAcceptScenario()

    await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })

    const recipientNegotiation = db.tables.agent_booking_negotiations.find((row) => row.id === 'neg-recipient')
    const organizerNegotiation = db.tables.agent_booking_negotiations.find((row) => row.id === 'neg-organizer')
    expect(recipientNegotiation?.status).toBe('agreed')
    expect(organizerNegotiation?.status).toBe('agreed')

    const acceptedCandidate = db.tables.agent_booking_candidates.find((row) => row.id === recipientNegotiation?.agreed_candidate_id)
    expect(acceptedCandidate?.status).toBe('accepted')

    const mirroredCandidate = db.tables.agent_booking_candidates.find((row) => row.negotiation_id === 'neg-organizer')
    expect(mirroredCandidate).toMatchObject({ start_time: '2026-10-01T15:00:00.000Z', end_time: '2026-10-01T15:30:00.000Z', status: 'accepted' })
    expect(organizerNegotiation?.agreed_candidate_id).toBe(mirroredCandidate?.id)
  })

  it('replaying the same accept request is refused and creates no extra events', async () => {
    seedAcceptScenario()

    const first = await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })
    expect(first.status).toBe(200)
    const replay = await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })
    const replayJson = await replay.json()

    // The negotiation is already 'agreed', so assertValidTransition refuses a
    // second accept outright — the state machine is the outer guard a lost
    // response and a genuine client retry both hit before anything downstream
    // could double-book either calendar.
    expect(replay.status).toBe(409)
    expect(replayJson.code).toBe('INVALID_STATUS')
    const events = db.tables.user_events.filter((row) => row.last_command_id?.startsWith('a2a-negotiation:task-1:'))
    expect(events).toHaveLength(2)
  })

  it('declining does not create any calendar event and mirrors a canceled status', async () => {
    seedAcceptScenario()

    const response = await POST(request({ decision: 'decline', reason: 'Not available' }), { params: { id: 'neg-recipient' } })
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json).toMatchObject({ success: true, code: 'MEETING_DECLINED', status: 'canceled' })
    expect(db.tables.user_events ?? []).toHaveLength(0)
    const organizerNegotiation = db.tables.agent_booking_negotiations.find((row) => row.id === 'neg-organizer')
    expect(organizerNegotiation?.status).toBe('canceled')
  })

  it('countering proposes a new candidate without creating any calendar event', async () => {
    seedAcceptScenario()

    const response = await POST(request({
      decision: 'counter', start: '2026-10-02T16:00:00.000Z', end: '2026-10-02T16:30:00.000Z', timezone: 'UTC',
    }), { params: { id: 'neg-recipient' } })
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json).toMatchObject({ success: true, code: 'MEETING_COUNTERED', status: 'countered' })
    expect(db.tables.user_events ?? []).toHaveLength(0)
    const recipientNegotiation = db.tables.agent_booking_negotiations.find((row) => row.id === 'neg-recipient')
    expect(recipientNegotiation?.status).toBe('countered')
    const organizerNegotiation = db.tables.agent_booking_negotiations.find((row) => row.id === 'neg-organizer')
    expect(organizerNegotiation?.status).toBe('countered')
    const mirroredCounter = db.tables.agent_booking_candidates.find((row) => (
      row.negotiation_id === 'neg-organizer' && row.start_time === '2026-10-02T16:00:00.000Z'
    ))
    expect(mirroredCounter).toBeTruthy()
    const notice = db.tables.notification_queue.find(row => row.entity_id === 'neg-organizer')
    expect(notice?.payload).toMatchObject({
      kind: 'a2a_scheduling_update', negotiation_id: 'neg-organizer', decision: 'counter',
      proposal_start: '2026-10-02T16:00:00.000Z', proposal_end: '2026-10-02T16:30:00.000Z',
    })
  })

  it('rejects a decision on a negotiation already finalized', async () => {
    db = seedAcceptScenario()
    db.tables.agent_booking_negotiations.find((row) => row.id === 'neg-recipient')!.status = 'finalized'

    const response = await POST(request({ decision: 'accept', candidateId: '11111111-1111-1111-1111-111111111111' }), { params: { id: 'neg-recipient' } })
    const json = await response.json()

    expect(response.status).toBe(409)
    expect(json.code).toBe('INVALID_STATUS')
    expect(db.tables.user_events ?? []).toHaveLength(0)
  })

  it('returns 401 when unauthenticated', async () => {
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: null }, error: { message: 'no session' } })) },
      from: () => { throw new Error('should not query without a session') },
    })

    const response = await POST(request({ decision: 'decline' }), { params: { id: 'neg-recipient' } })
    expect(response.status).toBe(401)
  })

  it('returns 404 for a negotiation the caller does not own', async () => {
    seedAcceptScenario()
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'someone-else' } }, error: null })) },
      from: db.from,
    })

    const response = await POST(request({ decision: 'decline' }), { params: { id: 'neg-recipient' } })
    expect(response.status).toBe(404)
  })

  it('returns 404 when the chosen candidate no longer exists', async () => {
    seedAcceptScenario()

    const response = await POST(request({ decision: 'accept', candidateId: '00000000-0000-0000-0000-000000000000' }), { params: { id: 'neg-recipient' } })
    const json = await response.json()

    expect(response.status).toBe(404)
    expect(json.code).toBe('CANDIDATE_NOT_FOUND')
  })

  it('rejects a counter whose end is not after its start', async () => {
    seedAcceptScenario()

    const response = await POST(request({
      decision: 'counter', start: '2026-10-02T16:30:00.000Z', end: '2026-10-02T16:00:00.000Z', timezone: 'UTC',
    }), { params: { id: 'neg-recipient' } })
    const json = await response.json()

    expect(response.status).toBe(400)
    expect(json.code).toBe('INVALID_TIME_RANGE')
  })
})
