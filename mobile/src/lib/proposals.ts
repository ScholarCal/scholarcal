import type { AgentNotification } from '../types'
import { currentOffer } from '../../../lib/requests/pendingRequests'

export type Slot = { start_time: string; end_time: string; timezone: string }
export type Candidate = Omit<Slot, 'timezone'> & { id: string; status: string; rank: number; proposed_by_agent_id?: string; created_at?: string }
export type Decision = { decision: 'accept'; candidateId: string } | { decision: 'decline' } | { decision: 'counter'; slot: Slot }
export type ProposalTap = { id: string; bookingOnly?: boolean; action: 'accept' | 'decline' | 'suggest' | 'open'; start?: string; end?: string }

export function proposalTap(actionId: string | undefined, payload?: Record<string, unknown>): ProposalTap | null {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : payload
  if (!data || !['a2a_meeting_proposal', 'a2a_scheduling_update', 'meeting_request', 'a2a_reschedule'].includes(String(data.kind))
    || data.moveId || (data.decision != null && data.decision !== 'counter')) return null
  const { proposal_start: start, proposal_end: end } = data
  const id = data.agent_message_id ?? data.negotiation_id
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return null
  const action = actionId === 'MEETING_ACCEPT' ? 'accept' : actionId === 'MEETING_DECLINE' ? 'decline'
    : (actionId === 'MEETING_RESCHEDULE' || actionId === 'MEETING_SUGGEST') ? 'suggest' : null
  if (!action) return null
  const ref = data.agent_message_id == null ? { id, bookingOnly: true } : { id }
  if (typeof start !== 'string' || typeof end !== 'string' || !(Date.parse(end) > Date.parse(start))) {
    return { ...ref, action: action === 'accept' ? 'open' : action }
  }
  return { ...ref, action, start, end }
}

// A focus refresh, StrictMode or returning to Contacts cannot replay a button.
const consumed = new WeakSet<ProposalTap>()
export function consumeTap(tap: ProposalTap) {
  if (consumed.has(tap)) return false
  consumed.add(tap)
  return true
}

export function decisionForTap(tap: ProposalTap, candidates: Candidate[]): Decision | null {
  if (tap.action === 'decline') return { decision: 'decline' }
  const { start, end } = tap
  if (!start || !end) return null
  const candidate = candidates.find(c => Date.parse(c.start_time) === Date.parse(start)
    && Date.parse(c.end_time) === Date.parse(end))
  return tap.action === 'accept' && candidate ? { decision: 'accept', candidateId: candidate.id } : null
}

export function openSlots(status: string, candidates: Candidate[]) {
  return ['proposed', 'countered'].includes(status)
    ? currentOffer(status, candidates).filter(c => c.status === 'proposed').sort((a, b) => a.rank - b.rank) : []
}

export function platformSlots(message: AgentNotification): Candidate[] {
  const times = message.type === 'meeting_proposal' ? message.payload.proposedTimes : message.payload.alternativeTimes
  if (!Array.isArray(times)) return []
  return times.flatMap((slot, rank) => slot && Date.parse(slot.end) > Date.parse(slot.start)
    ? [{ start_time: slot.start, end_time: slot.end, id: String(rank), rank, status: 'proposed' }] : [])
}

export function manualSlot(value: string, minutes: number): Slot | null {
  const start = new Date(value)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(minutes) || !(minutes > 0)) return null
  // A skipped local clock time during the spring DST transition rolls forward.
  const local = new Date(start.getTime() - start.getTimezoneOffset() * 60000)
  if (local.toISOString().slice(0, 16) !== value.slice(0, 16)) return null
  return { start_time: start.toISOString(), end_time: new Date(start.getTime() + minutes * 60000).toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
}

export function proposalRequest(booking: string | null, messageId: string, candidates: Candidate[], choice: Decision) {
  const counter = choice.decision === 'counter'
    ? { start: choice.slot.start_time, end: choice.slot.end_time, timezone: choice.slot.timezone } : null
  if (booking) return {
    method: 'POST', path: `/api/agent-bookings/negotiations/${encodeURIComponent(booking)}/respond`,
    body: counter ? { decision: 'counter', ...counter } : choice,
  }
  const selected = choice.decision === 'accept' ? candidates.find(c => c.id === choice.candidateId) : undefined
  if (choice.decision === 'accept' && !selected) throw new Error('This time is no longer available.')
  return {
    method: 'PATCH', path: '/api/agent/negotiate',
    body: { messageId, decision: choice.decision,
      ...(selected && { acceptedTime: { start: selected.start_time, end: selected.end_time } }),
      ...(counter && { counterTimes: [{ start: counter.start, end: counter.end }] }),
    },
  }
}
