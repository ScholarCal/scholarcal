import { beforeAll, beforeEach, afterAll, expect, it, vi } from 'vitest'
import { pairedFixture } from './pairedMoveFixture'
import { statusResponse } from './statusChoices'
import { createScheduleReplyNormalizer } from '@/lib/assistant/replyNormalizer/scheduleReplyNormalizer'
import { RescheduleHandler } from './skillHandlers/rescheduleHandler'

let db: Awaited<ReturnType<typeof pairedFixture>>
const original = { start: '2026-12-21T14:00:00Z', end: '2026-12-21T14:30:00Z' }
const proposed = { start: '2026-12-21T16:00:00Z', end: '2026-12-21T16:30:00Z' }
const move = { id: 'move', task: 'task', sender: 'a', original, proposed, timezone: 'UTC' }
const apply = (action = 'request') => db.apply('a','b',move,action)
const participants = ['a','b']
beforeAll(async () => { db = await pairedFixture() }, 30000)
afterAll(async () => { await db?.pg.close() })
beforeEach(async () => {
  await db.seed({
    agent_booking_negotiations: participants.map((id,i) => ({
      id, owner_user_id: id, host_agent_id: id, guest_agent_id: participants[1-i], title: 'Sync', status: 'agreed', metadata: {},
    })),
    user_events: participants.map(id => ({
      id, user_id: id, title: 'Sync', status: 'confirmed', source: 'negotiation', last_command_id: 'a2a-negotiation:task:user:' + id,
      start_time: original.start, end_time: original.end,
    })),
  })
})

const writes = ['update user_events','insert agent_booking_candidates','update agent_booking_negotiations']
const stages = [
  ...[...writes,'insert a2a_inbound_requests','insert notification_queue'].map(write => ['request',write]),
  ...[...writes,'update agent_booking_candidates','insert agent_booking_messages','update a2a_inbound_requests',
    'update notification_queue','insert notification_queue'].map(write => ['accept',write]),
  ['decline','insert notification_queue'],
]
it.each(stages)('rolls back %s on %s failure and allows retry', async (action,write) => {
  if (action !== 'request') await apply()
  const before = await db.snapshot()
  const [op,table] = write.split(' ')
  await db.pg.exec(`create trigger fault before ${op} on ${table} for each row execute function fail_write()`)
  try {
    await expect(apply(action)).rejects.toThrow('injected')
    expect(await db.snapshot()).toEqual(before)
  } finally {
    await db.pg.exec(`drop trigger fault on ${table}`)
  }
  await apply(action)
  expect((await db.snapshot()).agent_booking_candidates.find(c => c.negotiation_id === 'b')?.status)
    .toBe(action === 'request' ? 'proposed' : action === 'accept' ? 'accepted' : 'rejected')
})

it('keeps delivery successful when the final audit insert fails', async () => {
  await db.pg.exec('create trigger fault before insert on agent_booking_messages for each row execute function fail_write()')
  try { await apply() } finally { await db.pg.exec('drop trigger fault on agent_booking_messages') }
  const state = await db.snapshot()
  expect(state.notification_queue).toHaveLength(1)
  expect(state.a2a_inbound_requests[0].task_state).toBe('input-required')
  expect(state.agent_booking_negotiations.every(n => n.status === 'countered')).toBe(true)
})

it('serializes opposing requests from the same agreed snapshot to a single winner', async () => {
  const results = await Promise.allSettled([apply(), db.apply('b','a',{ ...move, id: 'other', sender: 'b' },'request')])
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  const state = await db.snapshot()
  expect(state.a2a_inbound_requests).toHaveLength(1)
  expect(state.agent_booking_candidates).toHaveLength(1)
  expect(new Set(state.agent_booking_negotiations.map(n => n.metadata.pendingMove.id)).size).toBe(1)
  expect(state.user_events.filter(e => Date.parse(e.start_time) === Date.parse(proposed.start))).toHaveLength(1)
})

it.each([true,false])('names each clash on move and busy decline restore, schedule over = %s', async over => {
  await db.pg.exec(`
    insert into user_settings values ('a',${over});
    insert into user_events(id,user_id,title,start_time,end_time,status) values
      ('busy','a','Dentist','${proposed.start}','${proposed.end}','confirmed');
    insert into external_events values ('import','a','Lab','${proposed.start}','${proposed.end}',null);
  `)
  await apply()
  await db.pg.exec(`insert into user_events(id,user_id,title,start_time,end_time,status)
    values ('new','a','Lecture','${original.start}','${original.end}','confirmed')`)
  await apply('decline')
  const state = await db.snapshot()
  const cards = state.notification_queue.filter(n => n.payload.kind === 'paired_clash')
  expect(cards).toHaveLength(2)
  for (const title of ['Dentist','Lab']) expect(cards.some(n => n.body.includes(title))).toBe(true)
  expect(cards.every(n => n.user_id === 'a' && n.payload.confirmed === over && n.payload.event_id === 'a')).toBe(true)
  expect(Date.parse(state.user_events.find(e => e.id === 'a')!.start_time)).toBe(Date.parse(original.start))
})

it('blocks ordinary counters on a pending paired move', async () => {
  const chain: any = { select: () => chain, eq: () => chain, maybeSingle: () => ({ data: {
    status: 'countered', host_agent_id: 'a', guest_agent_id: 'b', metadata: { pendingMove: move },
  } }) }
  await expect((new RescheduleHandler() as any).perform({ negotiationId: 'b' },
    { db: { from: () => chain }, recipient: { localDid: 'b', peerDid: 'a' } }, {})).rejects.toThrow('owner decision')
})

it('answers only the model-selected proposal even with a pending inbound move', async () => {
  const rows = [
    { id: 'in', title: 'Lab', status: 'countered', metadata: { pendingMove: { sender: 'peer' } } },
    { id: 'out', title: 'Dinner', status: 'countered', metadata: { pendingMove: { sender: 'out' } } },
  ]
  const query: any = { select: () => query, eq: vi.fn(() => query), limit: () => ({ data: rows }) }
  const client = { from: vi.fn(() => query) }
  const ask = (selection: unknown) => statusResponse(client, 'owner', selection)
  expect(await ask(undefined)).toBeNull()
  expect(client.from).not.toHaveBeenCalled()
  const reply = createScheduleReplyNormalizer().normalize(JSON.stringify({
    negotiation_status: { direction: 'outgoing' }, assistant_message: 'Checking', intent: { action: 'answer', text: 'Checking', sources: [] },
  }))
  expect((await ask(reply.negotiationStatus))?.assistant_message).toContain('Dinner')
  expect(query.eq).toHaveBeenCalledWith('owner_user_id', 'owner')
  expect((await ask({ direction: 'incoming' }))?.assistant_message).toContain('Review')
  expect((await ask({ direction: 'unknown' }))?.stage).toBe('clarification')
  expect((await ask({ direction: 'unknown', title: 'Dinner' }))?.assistant_message).toContain('Dinner')
  expect((await ask({ direction: 'outgoing', title: 'Lab' }))?.stage).toBe('clarification')
})

it.each([true, false])('restores confirmed with one plain notice, busy = %s', async busy => {
  await apply()
  await db.pg.exec(`
    insert into claw_agent_pairs values ('a','a','b','active','Alex');
    insert into user_settings values ('a',false);
  `)
  if (busy) {
    for (const name of ['Lab', 'Seminar']) {
      await db.pg.query("insert into external_events values ($1,'a',$1,$2,$3,null)", [name, original.start, original.end])
    }
  }
  await apply('decline')
  const state = await db.snapshot()
  expect(state.user_events.find(e => e.id === 'a')).toMatchObject({
    status: 'confirmed', start_time: new Date(original.start).toISOString(), end_time: new Date(original.end).toISOString(),
  })
  expect(state.external_events).toHaveLength(busy ? 2 : 0)
  for (const row of state.agent_booking_negotiations) expect(row.metadata).not.toHaveProperty('restoreMove')
  const notices = state.notification_queue.filter(n => n.user_id === 'a')
  expect(notices).toHaveLength(1)
  expect(notices[0].payload).toEqual({ kind: 'a2a_scheduling_update', decision: 'decline', moveId: move.id })
  if (busy) {
    expect(notices[0].body).toContain('Alex declined the new time; Sync is back at Dec 21, 2026 14:00 UTC, overlapping ')
    for (const name of ['Lab', 'Seminar']) expect(notices[0].body).toContain(name)
  } else expect(notices[0].body).toBe('Sync returned to its original time.')
})
