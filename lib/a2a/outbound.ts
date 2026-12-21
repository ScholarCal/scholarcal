import type { SupabaseClient } from '@supabase/supabase-js'
import type { NegotiationRequest } from '@/lib/agent/negotiator'
import { discoverPeerAgentCard, getPeerTask, retryDelayMinutes, sendMeetingProposal } from './client'
import type { A2ATask } from './types'
import { FALLBACK_GRACE_MS, shouldSendFallbackEmail } from './fallbackPolicy'
import { heldEmailDesk } from '@/lib/mail/heldEmails'

export type ContactA2APair = {
  id: string
  user_id: string
  local_did: string
  peer_did: string
  peer_proxy_origin: string
  peer_contact_email: string
}

export async function findA2APairForContact(
  db: SupabaseClient,
  userId: string,
  contactEmail: string,
): Promise<ContactA2APair | null> {
  try {
    const { data, error } = await (db as any).from('claw_agent_pairs')
      .select('id, user_id, local_did, peer_did, peer_proxy_origin, peer_contact_email')
      .eq('user_id', userId).eq('peer_contact_email', contactEmail.trim().toLowerCase())
      .eq('status', 'active').maybeSingle()
    return !error && data?.peer_proxy_origin ? data as ContactA2APair : null
  } catch {
    return null
  }
}

export async function applyRemoteTaskState(
  db: SupabaseClient,
  negotiationId: string,
  task: A2ATask,
): Promise<void> {
  const state = task.status.state
  if (state === 'completed') {
    const start = task.metadata?.agreedTimeStart
    const end = task.metadata?.agreedTimeEnd
    let candidateId: string | null = null
    if (typeof start === 'string' && typeof end === 'string') {
      const { data: candidate } = await (db as any).from('agent_booking_candidates')
        .select('id').eq('negotiation_id', negotiationId).eq('start_time', start).eq('end_time', end).maybeSingle()
      candidateId = candidate?.id ?? null
    }
    await (db as any).from('agent_booking_negotiations').update({
      status: candidateId ? 'agreed' : 'finalizing',
      ...(candidateId ? { agreed_candidate_id: candidateId } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', negotiationId)
  } else if (state === 'failed' || state === 'canceled') {
    await (db as any).from('agent_booking_negotiations')
      .update({ status: state === 'canceled' ? 'canceled' : 'failed', updated_at: new Date().toISOString() })
      .eq('id', negotiationId)
  } else if (state === 'input-required' && task.metadata?.negotiationStatus === 'countered') {
    const counterTimes = Array.isArray(task.metadata.counterTimes)
      ? task.metadata.counterTimes.filter((slot): slot is { start: string; end: string; timezone?: string } => (
          Boolean(slot)
          && typeof slot === 'object'
          && typeof (slot as Record<string, unknown>).start === 'string'
          && typeof (slot as Record<string, unknown>).end === 'string'
        ))
      : []
    const { data: negotiation } = await (db as any).from('agent_booking_negotiations')
      .select('guest_agent_id,timezone').eq('id', negotiationId).maybeSingle()
    for (const [rank, slot] of counterTimes.entries()) {
      const { data: existing } = await (db as any).from('agent_booking_candidates')
        .select('id').eq('negotiation_id', negotiationId)
        .eq('start_time', slot.start).eq('end_time', slot.end).maybeSingle()
      if (!existing) {
        await (db as any).from('agent_booking_candidates').insert({
          negotiation_id: negotiationId,
          proposed_by_agent_id: negotiation?.guest_agent_id ?? 'peer-agent',
          start_time: slot.start,
          end_time: slot.end,
          timezone: slot.timezone ?? negotiation?.timezone ?? 'UTC',
          status: 'proposed',
          rank,
        })
      }
    }
    await (db as any).from('agent_booking_negotiations')
      .update({ status: 'countered', updated_at: new Date().toISOString() })
      .eq('id', negotiationId)
  }
}

export async function startOutboundA2ANegotiation(input: {
  db: SupabaseClient
  serviceDb: SupabaseClient
  userId: string
  senderContactEmail?: string
  targetEmail: string
  request: NegotiationRequest
  proposedTimes: Array<{ start: string; end: string }>
  timezone?: string
  timeframeStart: string
  timeframeEnd: string
}): Promise<{ task: A2ATask; negotiationId: string; pair: ContactA2APair } | null> {
  const pair = await findA2APairForContact(input.db, input.userId, input.targetEmail)
  if (!pair) return null
  const card = await discoverPeerAgentCard(pair.peer_proxy_origin)
  const task = await sendMeetingProposal({
    db: input.serviceDb, localDid: pair.local_did, peerDid: pair.peer_did, endpoint: card.url,
    title: input.request.title, durationMinutes: input.request.durationMinutes,
    timezone: input.timezone,
    proposedTimes: input.proposedTimes, senderContactEmail: input.senderContactEmail,
    message: input.request.message,
  })
  if (!task?.id || !task.status?.state) throw new Error('A2A peer returned an invalid task')

  const { data: negotiation, error } = await (input.db as any).from('agent_booking_negotiations').insert({
    owner_user_id: input.userId,
    host_agent_id: pair.local_did,
    guest_agent_id: pair.peer_did,
    guest_endpoint: card.url,
    title: input.request.title,
    duration_minutes: input.request.durationMinutes,
    timeframe_start: input.timeframeStart,
    timeframe_end: input.timeframeEnd,
    timezone: input.timezone ?? 'UTC', status: 'proposed',
    idempotency_key: `a2a-outbound:${pair.id}:${task.id}`,
    metadata: { protocol: 'a2a', targetEmail: input.targetEmail, remoteContextId: task.contextId },
  }).select('id').single()
  if (error || !negotiation) throw new Error(error?.message ?? 'Failed to persist outbound A2A negotiation')

  const { error: candidatesError } = await (input.db as any).from('agent_booking_candidates').insert(
    input.proposedTimes.map((slot, rank) => ({
      negotiation_id: negotiation.id, proposed_by_agent_id: pair.local_did,
      start_time: slot.start, end_time: slot.end, timezone: input.timezone ?? 'UTC', status: 'proposed', rank,
    })),
  )
  if (candidatesError) throw new Error(candidatesError.message)

  const terminal = ['completed', 'failed', 'canceled'].includes(task.status.state)
  const { error: taskError } = await (input.serviceDb as any).from('a2a_outbound_tasks').insert({
    user_id: input.userId, negotiation_id: negotiation.id, pair_id: pair.id,
    local_did: pair.local_did, peer_did: pair.peer_did, endpoint: card.url,
    remote_task_id: task.id, remote_context_id: task.contextId, status: task.status.state,
    response: task, next_poll_at: new Date(Date.now() + 60_000).toISOString(),
  })
  if (taskError) throw new Error(taskError.message)
  if (terminal) await applyRemoteTaskState(input.serviceDb, negotiation.id, task)
  return { task, negotiationId: negotiation.id, pair }
}

async function sendFallbackEmail(db: SupabaseClient, task: Record<string, any>): Promise<boolean> {
  const { data: negotiation } = await (db as any).from('agent_booking_negotiations')
    .select('title, duration_minutes, status').eq('id', task.negotiation_id).maybeSingle()
  const { data: pair } = await (db as any).from('claw_agent_pairs')
    .select('peer_contact_email').eq('id', task.pair_id).maybeSingle()
  const targetEmail = pair?.peer_contact_email
  if (!negotiation || !targetEmail) return false
  const { data: candidates } = await (db as any).from('agent_booking_candidates')
    .select('start_time, end_time').eq('negotiation_id', task.negotiation_id).order('rank', { ascending: true })

  // An email cannot be recalled, so a dead task only reaches a person while the
  // proposal is still answerable. A backlog that went unpolled for weeks must
  // die quietly instead of proposing times that have already passed.
  const now = Date.now()
  const decision = shouldSendFallbackEmail({
    now,
    emailFallbackSent: Boolean(task.email_fallback_sent),
    expiresAt: task.expires_at,
    negotiationStatus: negotiation.status,
    candidates: candidates ?? [],
    recipientEmail: targetEmail,
  })
  if (!decision.send) {
    console.warn('[a2a] fallback email suppressed', { taskId: task.id, reason: decision.reason })
    return false
  }
  const futureSlots = (candidates ?? []).filter((slot: { start_time: string }) => Date.parse(slot.start_time) > now)
  const latestStart = Math.max(...futureSlots.map((slot: { start_time: string }) => Date.parse(slot.start_time)))
  const expiresAt = Date.parse(task.expires_at)
  const sendBefore = Math.min(latestStart, Number.isFinite(expiresAt) ? expiresAt + FALLBACK_GRACE_MS : latestStart)
  const slots = futureSlots.map((slot: any) => `- ${new Date(slot.start_time).toLocaleString()} to ${new Date(slot.end_time).toLocaleTimeString()}`).join('\n')
  // This used to sign itself "Sent by ScholarCal." — no name, so the recipient
  // could not tell whose agent was writing to them. The owner's Send now goes
  // through sendUserMail, which adds the same agent signature.
  const body = `Hello,\n\nWe'd like to schedule a ${negotiation.duration_minutes}-minute meeting titled "${negotiation.title}".\n\nWould any of these times work for you?\n${slots}\n\nThis email was sent after the paired agent connection was unavailable.`
  try {
    const { getGoogleConnection } = await import('@/lib/integrations/google')
    const { getMicrosoftConnection } = await import('@/lib/integrations/microsoft')
    const provider = await getGoogleConnection(db, task.user_id) ? 'google'
      : await getMicrosoftConnection(db, task.user_id) ? 'microsoft' : null
    if (!provider) return false
    // No one asked for this email: a background poll decided it. It waits for
    // the owner's Send click instead of going out on its own (SEC-013).
    // Returning true marks the fallback done, so it is held once, not per poll.
    await heldEmailDesk().hold(task.user_id, 'a2a_fallback', {
      provider,
      to: [targetEmail],
      subject: `Meeting Proposal: ${negotiation.title}`,
      body,
      context: { kind: 'a2a_fallback', negotiation_id: task.negotiation_id, send_before: sendBefore },
    })
    return true
  } catch { return false }
}

export async function pollOutboundA2ATasks(db: SupabaseClient, limit = 20): Promise<Array<Record<string, unknown>>> {
  const { data: tasks, error } = await (db as any).from('a2a_outbound_tasks')
    // Not '*': the jsonb `response` (the peer's whole task) is rewritten on every
    // poll and never read here, and this runs every minute.
    .select('id, user_id, status, local_did, peer_did, endpoint, remote_task_id, expires_at, attempts, negotiation_id, pair_id, email_fallback_sent')
    .in('status', ['submitted', 'working', 'input-required'])
    .lte('next_poll_at', new Date().toISOString()).order('next_poll_at', { ascending: true }).limit(limit)
  if (error) throw new Error(error.message)
  const results: Array<Record<string, unknown>> = []
  for (const task of tasks ?? []) {
    try {
      if (new Date(task.expires_at).getTime() <= Date.now()) throw new Error('A2A task expired')
      const remote = await getPeerTask({ db, localDid: task.local_did, peerDid: task.peer_did, endpoint: task.endpoint, taskId: task.remote_task_id })
      const terminal = ['completed', 'failed', 'canceled'].includes(remote.status.state)
      await (db as any).from('a2a_outbound_tasks').update({
        status: remote.status.state, response: remote, attempts: task.attempts + 1,
        last_polled_at: new Date().toISOString(), last_error: null,
        next_poll_at: new Date(Date.now() + retryDelayMinutes(task.attempts) * 60_000).toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('id', task.id)
      if (terminal) await applyRemoteTaskState(db, task.negotiation_id, remote)
      if ((remote.status.state === 'failed' || remote.status.state === 'canceled') && !task.email_fallback_sent) {
        const sent = await sendFallbackEmail(db, task)
        if (sent) await (db as any).from('a2a_outbound_tasks').update({ email_fallback_sent: true }).eq('id', task.id)
      }
      results.push({ id: task.id, status: remote.status.state })
    } catch (caught) {
      const attempts = task.attempts + 1
      const dead = attempts >= 5 || new Date(task.expires_at).getTime() <= Date.now()
      const message = caught instanceof Error ? caught.message : 'A2A poll failed'
      const sent = dead && !task.email_fallback_sent ? await sendFallbackEmail(db, task) : false
      await (db as any).from('a2a_outbound_tasks').update({
        status: dead ? 'dead_letter' : task.status, attempts, last_error: message,
        last_polled_at: new Date().toISOString(),
        next_poll_at: new Date(Date.now() + retryDelayMinutes(attempts - 1) * 60_000).toISOString(),
        email_fallback_sent: task.email_fallback_sent || sent, updated_at: new Date().toISOString(),
      }).eq('id', task.id)
      results.push({ id: task.id, status: dead ? 'dead_letter' : task.status, error: message })
    }
  }
  return results
}
