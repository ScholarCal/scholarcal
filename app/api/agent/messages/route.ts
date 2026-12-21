import { NextResponse } from 'next/server'
// Still referenced in a type position below, even though the handlers now
// authenticate through authenticateRequest.
import { createClient } from '@/lib/supabase/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { AgentIdentityService } from '@/lib/agent/identity'
import { AgentMessenger, type AgentMessage } from '@/lib/agent/messenger'
import { ClawInboxFeed } from '@/lib/claw/inboxFeed'
import { getClawServiceDb } from '@/lib/claw/serverDb'

export const dynamic = 'force-dynamic'

type AgentNotification = {
  id: string
  type:
    | AgentMessage['messageType']
    | 'skill_request'
    | 'agent_message'
  peer_name: string
  summary: string
  created_at: string
  status: 'pending' | 'processed'
  payload: Record<string, unknown>
}

type InboundA2ARow = {
  id: string
  local_did: string
  peer_did: string
  skill: 'schedule_meeting' | 'share_availability' | 'reschedule' | 'cancel' | 'delegate_task'
  negotiation_id: string | null
  task_id: string | null
  task_state: string
  response: Record<string, unknown> | null
  viewed_at: string | null
  created_at: string
}

function summarizeMessage(msg: AgentMessage): string {
  const payload = msg.payload && typeof msg.payload === 'object'
    ? msg.payload as Record<string, unknown>
    : {}
  switch (msg.messageType) {
    case 'meeting_proposal':
      return `Proposed a meeting: ${String(payload.title ?? 'Untitled')}`
    case 'accept':
      return 'Accepted your scheduling proposal'
    case 'decline':
      return `Declined your scheduling proposal${payload.reason ? `: ${String(payload.reason)}` : ''}`
    case 'counter_proposal':
      return `Counter-proposed with alternative times${payload.reason ? `: ${String(payload.reason)}` : ''}`
    case 'cancel':
      return `Cancelled the meeting${payload.reason ? `: ${String(payload.reason)}` : ''}`
    case 'availability_query':
      return 'Queried your availability'
    case 'availability_response':
      return 'Shared availability for scheduling'
  }
}

function externalMessageType(skill: InboundA2ARow['skill']): AgentNotification['type'] {
  if (skill === 'schedule_meeting') return 'meeting_proposal'
  if (skill === 'reschedule') return 'counter_proposal'
  if (skill === 'cancel') return 'cancel'
  return 'skill_request'
}

function externalSummary(row: InboundA2ARow, title: string | undefined): string {
  const subject = title || 'a meeting'
  if (row.skill === 'schedule_meeting') return `Proposed a meeting: ${subject}`
  if (row.skill === 'reschedule') return `Counter-proposed alternative times for ${subject}`
  if (row.skill === 'cancel') return `Cancelled ${subject}`
  return 'Delegated a task to your agent'
}

async function loadExternalNotifications(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<AgentNotification[]> {
  const { data, error } = await (supabase as any)
    .from('a2a_inbound_requests')
    .select('id, local_did, peer_did, skill, negotiation_id, task_id, task_state, response, viewed_at, created_at')
    .eq('user_id', userId)
    .in('skill', ['schedule_meeting', 'reschedule', 'cancel', 'delegate_task'])
    .order('created_at', { ascending: false })
    .limit(50)

  // Graceful mixed-schema rollout: legacy agent messages remain available if
  // the additive mobile-feed column has not reached this environment yet.
  if (error) {
    console.warn('[agent.messages.external_a2a_unavailable]', {
      userId,
      code: error.code,
      message: error.message,
    })
    return []
  }

  const rows = (data ?? []) as InboundA2ARow[]
  if (rows.length === 0) return []

  const negotiationIds = [...new Set(rows.flatMap((row) => row.negotiation_id ? [row.negotiation_id] : []))]
  const titles = new Map<string, string>()
  if (negotiationIds.length > 0) {
    const { data: negotiations } = await (supabase as any)
      .from('agent_booking_negotiations')
      .select('id, title')
      .in('id', negotiationIds)
    for (const negotiation of negotiations ?? []) {
      if (typeof negotiation.id === 'string' && typeof negotiation.title === 'string') {
        titles.set(negotiation.id, negotiation.title)
      }
    }
  }

  const peerDids = [...new Set(rows.map((row) => row.peer_did))]
  const peerNames = new Map<string, string>()
  if (peerDids.length > 0) {
    const { data: pairs } = await (supabase as any)
      .from('claw_agent_pairs')
      .select('peer_did, peer_human_name, peer_contact_email')
      .eq('user_id', userId)
      .in('peer_did', peerDids)
    for (const pair of pairs ?? []) {
      const name = String(pair.peer_human_name ?? pair.peer_contact_email ?? 'Connected agent')
      peerNames.set(String(pair.peer_did), name)
    }
  }

  return rows.map((row) => ({
    id: row.id,
    type: externalMessageType(row.skill),
    peer_name: peerNames.get(row.peer_did) ?? 'Connected agent',
    summary: externalSummary(row, row.negotiation_id ? titles.get(row.negotiation_id) : undefined),
    created_at: row.created_at,
    status: row.viewed_at ? 'processed' : 'pending',
    payload: {
      protocol: 'a2a',
      skill: row.skill,
      negotiation_id: row.negotiation_id,
      task_id: row.task_id,
      task_state: row.task_state,
      ...(row.response ?? {}),
    },
  }))
}

/**
 * GET /api/agent/messages
 *
 * `messages` preserves the established enriched platform-message contract.
 * `notifications` is an additive, privacy-safe mobile projection which also
 * includes durable paired external-A2A requests owned by this user.
 */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const url = new URL(request.url)
  const includeAll = url.searchParams.get('status') === 'all'
  const profile = await new AgentIdentityService(supabase).getOrCreateProfile(user.id)
  const messenger = new AgentMessenger(supabase)

  let messages: AgentMessage[]
  try {
    messages = includeAll
      ? await messenger.getRecent(profile.id, 50)
      : await messenger.getPending(profile.id)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not load agent messages' },
      { status: 500 },
    )
  }

  const senderIds = [...new Set(messages.map((msg) => msg.fromAgentId))]
  const senderNames = new Map<string, string>()
  if (senderIds.length > 0) {
    const { data: senders } = await (supabase as any)
      .from('agent_profiles')
      .select('id, display_name')
      .in('id', senderIds)
    for (const sender of senders ?? []) {
      senderNames.set(String(sender.id), String(sender.display_name ?? 'Unknown'))
    }
  }

  const conversationIds = [...new Set(messages.map((msg) => msg.conversationId))]
  const negotiationsByConversation = new Map<string, {
    id: string
    conversation_id: string
    subject: string | null
    status: string
  }>()
  if (conversationIds.length > 0) {
    const { data: negotiations } = await (supabase as any)
      .from('agent_negotiations')
      .select('id, conversation_id, subject, status')
      .in('conversation_id', conversationIds)
    for (const negotiation of negotiations ?? []) {
      negotiationsByConversation.set(String(negotiation.conversation_id), negotiation)
    }
  }

  const enriched = messages.map((msg) => {
    const negotiation = negotiationsByConversation.get(msg.conversationId)
    return {
      ...msg,
      fromDisplayName: senderNames.get(msg.fromAgentId) ?? 'Unknown',
      negotiationId: negotiation?.id ?? null,
      negotiationStatus: negotiation?.status ?? null,
      subject: negotiation?.subject ?? null,
    }
  })

  const platformNotifications: AgentNotification[] = messages.map((msg) => ({
    id: msg.id,
    type: msg.messageType,
    peer_name: senderNames.get(msg.fromAgentId) ?? 'Unknown',
    summary: summarizeMessage(msg),
    created_at: msg.createdAt,
    status: msg.status === 'pending' ? 'pending' : 'processed',
    payload: msg.payload && typeof msg.payload === 'object' ? msg.payload as Record<string, unknown> : {},
  }))
  const externalNotifications = await loadExternalNotifications(supabase, user.id)
  // Messages from the Clawdentity agent inbox (AGT-017).
  const clawNotifications = await new ClawInboxFeed(supabase, getClawServiceDb).list(user.id).catch(() => [])
  const notifications = [...platformNotifications, ...externalNotifications, ...clawNotifications]
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
    .slice(0, 50)

  return NextResponse.json({ messages: enriched, notifications })
}

/**
 * PATCH /api/agent/messages — acknowledge an owned platform, external A2A, or
 * Clawdentity inbox (AGT-017) feed item. The identifier never bypasses the normal owner predicates.
 */
export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  if (!body?.id || typeof body.id !== 'string') {
    return NextResponse.json({ error: 'Message ID is required' }, { status: 400 })
  }
  if (body.status !== undefined && body.status !== 'processed') {
    return NextResponse.json({ error: 'Only processed status is supported' }, { status: 400 })
  }

  const profile = await new AgentIdentityService(supabase).getOrCreateProfile(user.id)
  const { data: platformMessage, error: platformError } = await (supabase as any)
    .from('agent_messages')
    .select('id')
    .eq('id', body.id)
    .eq('to_agent_id', profile.id)
    .maybeSingle()
  if (platformError) {
    return NextResponse.json({ error: platformError.message }, { status: 500 })
  }
  if (platformMessage) {
    try {
      await new AgentMessenger(supabase).markProcessed(body.id)
      return NextResponse.json({ updated: true, source: 'platform_agent' })
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Failed to update message' },
        { status: 500 },
      )
    }
  }

  const { data: externalMessage, error: externalError } = await (supabase as any)
    .from('a2a_inbound_requests')
    .select('id')
    .eq('id', body.id)
    .eq('user_id', user.id)
    .maybeSingle()
  if (externalError) {
    return NextResponse.json({ error: externalError.message }, { status: 500 })
  }
  if (!externalMessage) {
    try {
      const marked = await new ClawInboxFeed(supabase, getClawServiceDb).markRead(user.id, body.id)
      if (marked) return NextResponse.json({ updated: true, source: 'claw_inbox' })
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Failed to update message' },
        { status: 500 },
      )
    }
    return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  }

  const { error: updateError } = await (supabase as any)
    .from('a2a_inbound_requests')
    .update({ viewed_at: new Date().toISOString() })
    .eq('id', body.id)
    .eq('user_id', user.id)
  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 })
  }
  return NextResponse.json({ updated: true, source: 'external_a2a' })
}
