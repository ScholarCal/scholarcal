import { assertValidTransition } from '@/lib/bookings/stateMachine'
import { syncMovedEvent } from '@/lib/invitations/coordinatedInvitation'

type Slot = { start: string; end: string }
type Move = { id: string; task: string; sender: string; original: Slot; proposed: Slot; timezone: string; candidateId?: string }
type Db = { from(table: string): any }

async function one(query: any) {
  const { data, error } = await query.single()
  if (error || !data) throw new Error(error?.message ?? 'Paired meeting unavailable')
  return data
}

// Derive both calendars from the original service-owned delivery. Never take a
// peer user, negotiation or event ID from model parameters or booking metadata.
async function pair(db: Db, taskId: string, userId: string) {
  const task = await one(db.from('a2a_outbound_tasks').select('*').eq('id', taskId))
  const load = async (id: string, local: string, remote: string) => {
    const booking = await one(db.from('agent_booking_negotiations').select('*')
      .eq('id', id).eq('host_agent_id', local).eq('guest_agent_id', remote))
    const event = await one(db.from('user_events').select('*').eq('user_id', booking.owner_user_id)
      .eq('last_command_id', `a2a-negotiation:${taskId}:user:${booking.owner_user_id}`).eq('source', 'negotiation'))
    if (event.status !== 'confirmed' && !(event.status === 'tentative' && booking.metadata?.restoreMove)) throw new Error('Meeting is no longer confirmed')
    return { booking, event }
  }
  const a = await load(task.negotiation_id, task.local_did, task.peer_did)
  const b = await load(task.remote_task_id, task.peer_did, task.local_did)
  if (task.user_id !== a.event.user_id || ![a.event.user_id, b.event.user_id].includes(userId)) throw new Error('Invalid meeting owner')
  return a.event.user_id === userId ? [a, b] : [b, a]
}

async function applyMove(db: Db, move: Move, peer: string, event: any, action: 'request' | 'accept' | 'decline' | `confirm:${string}`) {
  const { data, error } = await (db as any).rpc('apply_paired_move', {
    p_sender: move.sender, p_peer: peer, p_move: move, p_action: action,
  })
  if (error || !data) throw new Error(error?.message ?? 'Meeting changed')
  // Only propagate committed changes. A provider outage cannot undo delivery.
  await syncMovedEvent(db, data, event).catch(error => console.error('[pairedMove.sync]', error))
}

export async function requestPairedMove(db: Db, userId: string, eventId: string, taskId: string, proposed: Slot, timezone: string) {
  const [{ booking, event }, peer] = await pair(db, taskId, userId)
  if (event.id !== eventId) throw new Error('Invalid meeting event')
  const pending: Move | undefined = booking.metadata?.pendingMove
  if (pending && pending.sender === booking.id && pending.proposed.start === proposed.start) return pending.id
  if (!assertValidTransition(booking.status, 'reschedule').valid || peer.booking.status !== 'agreed') throw new Error('Meeting already under review')
  if (Date.parse(event.start_time) === Date.parse(proposed.start)) return
  if (Date.parse(proposed.end) - Date.parse(proposed.start) !== booking.duration_minutes * 60000) throw new Error('Keep the original meeting duration')
  const move: Move = { id: crypto.randomUUID(), task: taskId, sender: booking.id, timezone,
    original: booking.metadata?.restoreMove?.original ?? { start: event.start_time, end: event.end_time }, proposed }
  await applyMove(db, move, peer.booking.id, event, 'request')
  return move.id
}

// Compatibility for pre-Dec 20 cards only. New declines finish in apply_paired_move.
export async function confirmPairedRestore(db: Db, userId: string, task: string, key: string) {
  const [{ booking, event }, peer] = await pair(db, task, userId)
  const move: Move = booking.metadata?.restoreMove
  if (!move || move.task !== task || move.sender !== booking.id) throw new Error('Stale restore')
  await applyMove(db, move, peer.booking.id, event, `confirm:${key}`)
}

export async function decidePairedMove(db: Db, userId: string, id: string, taskId: string, decision: 'accept' | 'decline', candidateId?: string) {
  const [recipient, sender] = await pair(db, taskId, userId)
  const move: Move = sender.booking.metadata?.pendingMove
  const incoming: Move = recipient.booking.metadata?.pendingMove
  if (!move || !incoming || recipient.booking.id !== id || move.sender !== sender.booking.id || incoming.id !== move.id
    || incoming.task !== taskId || move.task !== taskId || incoming.sender !== sender.booking.id
    || incoming.proposed.start !== move.proposed.start || incoming.proposed.end !== move.proposed.end
    || Date.parse(sender.event.start_time) !== Date.parse(move.proposed.start)
    || Date.parse(recipient.event.start_time) !== Date.parse(move.original.start)
    || (decision === 'accept' && incoming.candidateId !== candidateId)) throw new Error('Stale reschedule request')
  await applyMove(db, move, id, decision === 'accept' ? recipient.event : sender.event, decision)
}
