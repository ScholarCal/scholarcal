import type { SupabaseClient } from '@supabase/supabase-js'
import type { A2ATask, A2ATaskState } from '../types'
import type { InboundSkillRequest } from '../skillContracts'
import { SlotEvaluator } from '@/lib/agent/slotEvaluator'
import { LocalEventsSource, buildAvailabilityProfile } from '@/lib/agent/availabilityProfile'
import { RuleBasedRanker } from '@/lib/agent/rankers/ruleBasedRanker'
import { loadSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'
import type { PairedRecipient } from './types'

export function bookingState(status: string): A2ATaskState {
  if (status === 'finalized' || status === 'agreed') return 'completed'
  if (status === 'canceled') return 'canceled'
  if (status === 'failed' || status === 'expired') return 'failed'
  if (status === 'proposed' || status === 'countered') return 'input-required'
  return 'working'
}

export function taskFromBooking(
  booking: Record<string, unknown>,
  candidate?: Record<string, unknown> | null,
  counterTimes: Array<{ start: string; end: string; timezone: string }> = [],
): A2ATask {
  return {
    id: String(booking.id),
    contextId: String((booking.metadata as Record<string, unknown> | null)?.conversationId ?? booking.id),
    kind: 'task',
    status: { state: bookingState(String(booking.status)), timestamp: new Date().toISOString() },
    metadata: {
      negotiationStatus: booking.status,
      agreedTimeStart: candidate?.start_time ?? null,
      agreedTimeEnd: candidate?.end_time ?? null,
      ...(counterTimes.length > 0 ? { counterTimes } : {}),
    },
  }
}

export async function loadBookingTask(db: SupabaseClient, negotiationId: string): Promise<A2ATask | null> {
  const { data: booking } = await (db as any).from('agent_booking_negotiations')
    .select('id, status, agreed_candidate_id, host_agent_id, metadata').eq('id', negotiationId).maybeSingle()
  if (!booking) return null
  let candidate = null
  let counterTimes: Array<{ start: string; end: string; timezone: string }> = []
  if (booking.agreed_candidate_id) {
    const result = await (db as any).from('agent_booking_candidates')
      .select('start_time, end_time').eq('id', booking.agreed_candidate_id).maybeSingle()
    candidate = result.data ?? null
  }
  if (booking.status === 'countered') {
    const { data: counters } = await (db as any).from('agent_booking_candidates')
      .select('start_time,end_time,timezone')
      .eq('negotiation_id', negotiationId)
      .eq('proposed_by_agent_id', booking.host_agent_id)
      .eq('status', 'proposed')
      .order('rank', { ascending: true })
    counterTimes = (counters ?? []).map((slot: any) => ({
      start: slot.start_time,
      end: slot.end_time,
      timezone: slot.timezone,
    }))
  }
  return taskFromBooking(booking, candidate, counterTimes)
}

export type StoredSkillRequest = {
  id: string
  user_id: string
  local_did: string
  peer_did: string
  message_id: string
  negotiation_id: string | null
  task_id: string | null
  skill: InboundSkillRequest['skill']
  task_state: A2ATaskState
  context_id: string | null
  response: Record<string, unknown> | null
}

const storedSkillColumns = [
  'id',
  'user_id',
  'local_did',
  'peer_did',
  'message_id',
  'negotiation_id',
  'task_id',
  'skill',
  'task_state',
  'context_id',
  'response',
].join(', ')

export function taskFromStoredSkill(row: StoredSkillRequest, bookingTask?: A2ATask | null): A2ATask {
  return {
    id: row.id,
    contextId: row.context_id ?? row.message_id,
    kind: 'task',
    status: {
      state: bookingTask?.status.state ?? row.task_state,
      timestamp: new Date().toISOString(),
    },
    metadata: {
      skill: row.skill,
      ...(row.response ?? {}),
      ...(bookingTask?.metadata ?? {}),
    },
  }
}

export async function loadStoredSkillByMessage(
  db: SupabaseClient,
  recipient: PairedRecipient,
  messageId: string,
): Promise<StoredSkillRequest | null> {
  const { data } = await (db as any).from('a2a_inbound_requests')
    .select(storedSkillColumns)
    .eq('user_id', recipient.userId)
    .eq('local_did', recipient.localDid)
    .eq('peer_did', recipient.peerDid)
    .eq('message_id', messageId)
    .maybeSingle()
  return data ?? null
}

export async function loadStoredSkillTask(
  db: SupabaseClient,
  recipient: PairedRecipient,
  requestId: string,
): Promise<A2ATask | null> {
  const { data } = await (db as any).from('a2a_inbound_requests')
    .select(storedSkillColumns)
    .eq('id', requestId)
    .eq('user_id', recipient.userId)
    .eq('local_did', recipient.localDid)
    .eq('peer_did', recipient.peerDid)
    .maybeSingle()
  if (!data || data.skill === 'schedule_meeting') return null
  const bookingTask = data.skill === 'reschedule' && data.negotiation_id
    ? await loadBookingTask(db, data.negotiation_id)
    : null
  return taskFromStoredSkill(data, bookingTask)
}

export async function reserveStoredSkill(input: {
  db: SupabaseClient
  recipient: PairedRecipient
  messageId: string
  skill: Exclude<InboundSkillRequest['skill'], 'schedule_meeting'>
}): Promise<{ row: StoredSkillRequest; created: boolean }> {
  const existing = await loadStoredSkillByMessage(input.db, input.recipient, input.messageId)
  if (existing) return { row: existing, created: false }

  const { data, error } = await (input.db as any).from('a2a_inbound_requests').insert({
    user_id: input.recipient.userId,
    local_did: input.recipient.localDid,
    peer_did: input.recipient.peerDid,
    message_id: input.messageId,
    skill: input.skill,
    task_state: 'working',
    context_id: input.messageId,
    response: {},
  }).select(storedSkillColumns).single()
  if (!error && data) return { row: data, created: true }

  // A concurrent delivery may have won the unique (peer_did, message_id)
  // insert. Return that durable task instead of running the action twice.
  const raced = await loadStoredSkillByMessage(input.db, input.recipient, input.messageId)
  if (raced) return { row: raced, created: false }
  throw new Error(error?.message ?? 'Failed to reserve inbound A2A task')
}

export async function finishStoredSkill(input: {
  db: SupabaseClient
  row: StoredSkillRequest
  state: A2ATaskState
  response: Record<string, unknown>
  negotiationId?: string | null
  taskId?: string | null
}): Promise<A2ATask> {
  const patch = {
    task_state: input.state,
    response: input.response,
    negotiation_id: input.negotiationId ?? input.row.negotiation_id,
    task_id: input.taskId ?? input.row.task_id,
    updated_at: new Date().toISOString(),
  }
  const { error } = await (input.db as any).from('a2a_inbound_requests')
    .update(patch)
    .eq('id', input.row.id)
    .eq('user_id', input.row.user_id)
  if (error) throw new Error(error.message)
  return taskFromStoredSkill({ ...input.row, ...patch })
}

function slotWindow(slots: Array<{ start: string; end: string }>): { start: string; end: string } {
  return {
    start: new Date(Math.min(...slots.map((slot) => new Date(slot.start).getTime()))).toISOString(),
    end: new Date(Math.max(...slots.map((slot) => new Date(slot.end).getTime()))).toISOString(),
  }
}

/**
 * Builds this user's availability ranker for a set of candidate slots —
 * callers rank/bestSlot without ever seeing events.
 *
 * Returns a RuleBasedRanker, which *is-a* SlotEvaluator, so every existing
 * caller keeps working against the declared type. What changes is what it
 * knows: the projection now reads `external_events` as well as `user_events`
 * (an imported Google/Outlook event blocks time), filters to schedulable
 * statuses (a cancelled event no longer reads as busy), and applies the
 * owner's working hours, buffer, and daily cap (AVL-003).
 *
 * Preferences and timezone are best-effort. A peer's availability question
 * must still get an answer if settings are unreadable, just a less tailored
 * one — so both fall back to defaults rather than throwing.
 */
export async function buildEvaluatorForUser(
  db: SupabaseClient,
  userId: string,
  slots: Array<{ start: string; end: string }>,
): Promise<SlotEvaluator> {
  const window = slotWindow(slots)
  const [preferences, timezone] = await Promise.all([
    loadSchedulingPreferences(db, userId),
    loadUserTimezone(db, userId),
  ])

  const profile = await buildAvailabilityProfile({
    source: new LocalEventsSource(db as any, userId),
    window,
    timezone,
    preferences,
  })
  return new RuleBasedRanker(profile)
}

async function loadUserTimezone(db: SupabaseClient, userId: string): Promise<string> {
  try {
    const { data } = await (db as any).from('user_settings')
      .select('timezone').eq('user_id', userId).maybeSingle()
    const timezone = data?.timezone
    return typeof timezone === 'string' && timezone.trim() ? timezone.trim() : 'UTC'
  } catch {
    return 'UTC'
  }
}

export async function loadScopedNegotiation(
  db: SupabaseClient,
  recipient: PairedRecipient,
  negotiationId: string,
): Promise<Record<string, any> | null> {
  const { data } = await (db as any).from('agent_booking_negotiations')
    .select('id, status, host_agent_id, guest_agent_id, title, duration_minutes, metadata')
    .eq('id', negotiationId)
    .eq('owner_user_id', recipient.userId)
    .maybeSingle()
  if (!data) return null
  const participants = new Set([data.host_agent_id, data.guest_agent_id])
  return participants.has(recipient.localDid) && participants.has(recipient.peerDid) ? data : null
}

/** Only show an open candidate from this round, in the handler's ranked order. */
export function proposedInterval(candidates: readonly { status: string; start_time: string; end_time: string }[]) {
  const first = candidates.find(slot => slot.status === 'proposed')
  return first ? { proposal_start: first.start_time, proposal_end: first.end_time } : {}
}

export async function notifyInboundSkill(input: {
  db: SupabaseClient
  recipient: PairedRecipient
  row: StoredSkillRequest
  entityType: 'booking' | 'task'
  entityId: string
  title: string
  body: string
  payload: Record<string, unknown>
}) {
  await (input.db as any).from('notification_queue').insert({
    user_id: input.recipient.userId,
    entity_type: input.entityType,
    entity_id: input.entityId,
    channel: 'in_app',
    title: input.title,
    body: input.body,
    payload: input.payload,
    scheduled_for: new Date().toISOString(),
    status: 'sent',
    sent_at: new Date().toISOString(),
    idempotency_key: `a2a-skill:${input.recipient.peerDid}:${input.row.message_id}`,
  }).then(() => {}, () => {})
}
