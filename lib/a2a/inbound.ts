import type { SupabaseClient } from '@supabase/supabase-js'
import type { A2ATask } from './types'
import {
  parseInboundMeetingProposal,
  parseInboundSkillRequest,
  type InboundMeetingProposal,
  type InboundSkillRequest,
} from './skillContracts'
import { getSkillHandler } from './skillHandlers/registry'
import { ScheduleMeetingHandler } from './skillHandlers/scheduleMeetingHandler'
import { loadBookingTask, loadStoredSkillTask } from './skillHandlers/shared'
import type { PairedRecipient } from './skillHandlers/types'
import { enqueueContactNotification } from '@/lib/notifications/contactNotifications'

export { parseInboundMeetingProposal, parseInboundSkillRequest }
export type { InboundMeetingProposal, InboundSkillRequest }
export type { PairedRecipient }

export async function resolvePairedRecipient(
  db: SupabaseClient,
  localDid: string,
  peerDid: string,
): Promise<PairedRecipient | null> {
  const { data: identity } = await (db as any).from('claw_agent_identities')
    .select('did, user_id, status').eq('did', localDid).maybeSingle()
  if (!identity || identity.status !== 'active') return null
  const { data: pair } = await (db as any).from('claw_agent_pairs')
    .select('id, user_id, peer_proxy_origin, peer_contact_email, peer_human_name, status')
    .eq('local_did', localDid).eq('peer_did', peerDid).eq('status', 'active').maybeSingle()
  if (!pair || pair.user_id !== identity.user_id) return null
  return {
    userId: identity.user_id,
    localDid,
    peerDid,
    pairId: pair.id,
    peerProxyOrigin: pair.peer_proxy_origin ?? null,
    peerContactEmail: pair.peer_contact_email ?? null,
    peerHumanName: pair.peer_human_name ?? null,
  }
}

/**
 * Skills whose handler already writes its own in-app notification_queue row
 * via `notifyInboundSkill`. Adding another here would show the user the same
 * arrival twice, so this path contributes only the remaining channels.
 */
const HANDLERS_OWNING_IN_APP: ReadonlySet<InboundSkillRequest['skill']> = new Set([
  // ScheduleMeetingHandler inserts its own in-app 'booking' row.
  'schedule_meeting',
  'reschedule',
  'delegate_task',
])

async function enqueueInboundAgentPush(input: {
  db: SupabaseClient
  recipient: PairedRecipient
  messageId: string
  request: InboundSkillRequest
}): Promise<void> {
  // Privacy-filtered availability exchange is automatic machine traffic and
  // should not buzz the user. The remaining skills create visible work or
  // require scheduling attention.
  if (input.request.skill === 'share_availability') return

  const { data: stored, error } = await (input.db as any)
    .from('a2a_inbound_requests')
    .select('id, negotiation_id')
    .eq('user_id', input.recipient.userId)
    .eq('local_did', input.recipient.localDid)
    .eq('peer_did', input.recipient.peerDid)
    .eq('message_id', input.messageId)
    .maybeSingle()
  if (error || !stored?.id) {
    throw new Error(error?.message ?? 'Durable inbound A2A request was not found')
  }

  const peerName = input.recipient.peerHumanName
    ?? input.recipient.peerContactEmail
    ?? 'a connected agent'

  // The owner's own delivery settings decide how their agent reaches them.
  // This used to be hardcoded to push, which meant an owner without the mobile
  // app installed was never told anything had arrived — a proposal would sit
  // in a2a_inbound_requests with no signal that it existed.
  const recipientSettings = await loadRecipientDeliverySettings(input.db, input.recipient.userId)

  // The schedule_meeting, reschedule and delegate_task handlers already write
  // their own in-app row, so this path drops only that channel. It must not
  // pass an explicit `channels` list: that would bypass the recipient's own
  // email/SMS opt-outs and SMS consent.
  const excludeChannels = HANDLERS_OWNING_IN_APP.has(input.request.skill)
    ? (['in_app'] as const)
    : null

  // A reschedule carries only a booking reference. Keep the query scoped
  // to this owner's durable request and never include a previous round.
  let proposal
  if (input.request.skill === 'schedule_meeting' || input.request.skill === 'reschedule') {
    const times = input.request.proposedTimes ?? []
    let title = input.request.skill === 'schedule_meeting' ? input.request.title : undefined
    proposal = { title, times }
    if (stored.negotiation_id) {
      try {
        const { data } = await (input.db as any).from('agent_booking_negotiations')
          .select('title, agent_booking_candidates!agent_booking_candidates_negotiation_id_fkey(start_time,end_time,status,rank,proposed_by_agent_id)')
          .eq('owner_user_id', input.recipient.userId).eq('id', stored.negotiation_id).maybeSingle()
        title = data?.title ?? title
        const ranked: { start_time: string; end_time: string; status: string; rank: number; proposed_by_agent_id: string }[] | undefined = data?.agent_booking_candidates
        if (ranked) {
          const available = ranked.filter(row => row.status === 'proposed' && row.proposed_by_agent_id === input.recipient.peerDid)
            .sort((a, b) => a.rank - b.rank)
            .flatMap(row => times.filter(slot => Date.parse(slot.start) === Date.parse(row.start_time)
              && Date.parse(slot.end) === Date.parse(row.end_time)))
          proposal = { title, times: [...new Set(available)] }
        }
      } catch {
        // An unavailable ranking must not suppress delivery.
      }
    }
  }

  if (input.request.skill === 'schedule_meeting') {
    await enqueueContactNotification({
      type: 'a2a_meeting_proposal',
      target: { userId: input.recipient.userId, entityId: stored.id },
      peerName,
      detail: input.request.title,
      proposal,
      recipient: recipientSettings,
      ...(excludeChannels ? { excludeChannels: [...excludeChannels] } : {}),
      source: 'external_a2a',
    }, input.db as any)
    return
  }

  if (input.request.skill === 'reschedule' || input.request.skill === 'cancel') {
    await enqueueContactNotification({
      type: 'a2a_scheduling_update',
      decision: input.request.skill === 'reschedule' ? 'counter' : 'cancel',
      target: { userId: input.recipient.userId, entityId: stored.id },
      peerName,
      detail: input.request.skill === 'reschedule'
        ? 'counter-proposed new times'
        : 'cancelled your proposal',
      proposal,
      recipient: recipientSettings,
      ...(excludeChannels ? { excludeChannels: [...excludeChannels] } : {}),
      source: 'external_a2a',
    }, input.db as any)
    return
  }

  await enqueueContactNotification({
    type: 'a2a_skill_request',
    target: { userId: input.recipient.userId, entityId: stored.id },
    peerName,
    detail: `Delegated: ${input.request.title}`,
    recipient: recipientSettings,
    ...(excludeChannels ? { excludeChannels: [...excludeChannels] } : {}),
    source: 'external_a2a',
  }, input.db as any)
}

/**
 * Load the recipient's delivery settings. Never throws: an unreadable settings
 * row degrades to in-app only, which is what `enqueueContactNotification` does
 * with a null recipient anyway.
 */
async function loadRecipientDeliverySettings(db: SupabaseClient, userId: string) {
  try {
    const { data } = await (db as any)
      .from('user_settings')
      .select('timezone, notify_in_app, notify_push, notify_email, notify_sms, phone_number, phone_verified_at, sms_opt_out_at')
      .eq('user_id', userId)
      .maybeSingle()
    return data ?? null
  } catch {
    return null
  }
}

export async function receiveInboundMeetingProposal(input: {
  db: SupabaseClient
  recipient: PairedRecipient
  messageId: string
  proposal: InboundMeetingProposal
}): Promise<A2ATask> {
  const task = await new ScheduleMeetingHandler().handle(input.proposal, input.messageId, {
    db: input.db,
    recipient: input.recipient,
  })
  await enqueueInboundAgentPush({
    db: input.db,
    recipient: input.recipient,
    messageId: input.messageId,
    request: input.proposal,
  }).catch((err) => console.error('[a2a.inbound.notify] Failed to enqueue push:', err))

  return task
}

export async function receiveInboundSkillRequest(input: {
  db: SupabaseClient
  recipient: PairedRecipient
  messageId: string
  request: InboundSkillRequest
}): Promise<A2ATask> {
  const task = await getSkillHandler(input.request.skill).handle(input.request, input.messageId, {
    db: input.db,
    recipient: input.recipient,
  })
  await enqueueInboundAgentPush(input)
    .catch((err) => console.error('[a2a.inbound.notify] Failed to enqueue push:', err))
  return task
}

export async function getInboundTask(input: {
  db: SupabaseClient
  recipient: PairedRecipient
  taskId: string
}): Promise<A2ATask | null> {
  const storedTask = await loadStoredSkillTask(input.db, input.recipient, input.taskId)
  if (storedTask) return storedTask
  const { data: request } = await (input.db as any).from('a2a_inbound_requests')
    .select('negotiation_id').eq('negotiation_id', input.taskId)
    .eq('skill', 'schedule_meeting')
    .eq('user_id', input.recipient.userId).eq('local_did', input.recipient.localDid)
    .eq('peer_did', input.recipient.peerDid).maybeSingle()
  return request ? loadBookingTask(input.db, request.negotiation_id) : null
}
