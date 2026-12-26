/**
 * Agent messenger — send and manage agent-to-agent messages.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentMessageType, AgentMessagePayload } from './protocol'

export type AgentMessage = {
  id: string
  conversationId: string
  fromAgentId: string
  toAgentId: string
  messageType: AgentMessageType
  payload: AgentMessagePayload
  status: 'pending' | 'processed' | 'expired' | 'failed'
  requiresUserConfirmation: boolean
  userConfirmed: boolean | null
  expiresAt: string | null
  trustLevel: 'auto' | 'confirm' | 'deny' | 'irreversible'
  riskPolicy: 'static' | 'risk_based'
  meta: Record<string, unknown>
  createdAt: string
}

/**
 * Delivery settings for the message's recipient, or null if unavailable.
 *
 * Read with the server-only admin client: the sender's own session (cookie
 * callers of /api/agent/messages) cannot read another user's settings under
 * RLS, which would silently drop every recipient to the in-app + push default.
 */
async function loadRecipientDeliverySettings(
  userId: string,
): Promise<Record<string, unknown> | null> {
  try {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { data, error } = await (createAdminClient() as any)
      .from('user_settings')
      .select('timezone, notify_in_app, notify_push, notify_email, notify_sms, phone_number, phone_verified_at, sms_opt_out_at')
      .eq('user_id', userId)
      .maybeSingle()
    return error ? null : (data ?? null)
  } catch {
    return null
  }
}

async function notifyMessageRecipient(
  supabase: SupabaseClient,
  message: AgentMessage,
): Promise<void> {
  if (!['meeting_proposal', 'accept', 'decline', 'counter_proposal', 'cancel'].includes(message.messageType)) {
    return
  }

  const { data: profiles, error } = await supabase
    .from('agent_profiles')
    .select('id, user_id, display_name')
    .in('id', [message.fromAgentId, message.toAgentId])
  if (error) throw new Error(error.message)

  const sender = (profiles ?? []).find((profile) => profile.id === message.fromAgentId)
  const recipient = (profiles ?? []).find((profile) => profile.id === message.toAgentId)
  if (!recipient?.user_id) return

  const payload = message.payload && typeof message.payload === 'object'
    ? message.payload as Record<string, unknown>
    : {}
  const { enqueueContactNotification } = await import('@/lib/notifications/contactNotifications')

  // Reach the recipient the way they asked to be reached, not just in-app and
  // push. Their own agent is the right sender for this: emailing them about a
  // proposal from their own account would arrive as mail from themselves.
  //
  // Best-effort by design. An unreadable settings row must not cost the user
  // the notification entirely — enqueueContactNotification falls back to the
  // established in-app + push default when no settings are supplied.
  const recipientSettings = await loadRecipientDeliverySettings(recipient.user_id)

  const times = message.messageType === 'counter_proposal' ? payload.alternativeTimes : payload.proposedTimes
  const proposal = Array.isArray(times) ? { title: String(payload.title ?? ''), times } : undefined

  if (message.messageType === 'meeting_proposal') {
    await enqueueContactNotification({
      type: 'a2a_meeting_proposal',
      target: { userId: recipient.user_id, entityId: message.id },
      peerName: sender?.display_name ?? 'a connected agent',
      detail: String(payload.title ?? 'a meeting'),
      proposal,
      recipient: recipientSettings ?? null,
      source: 'platform_agent',
    })
    return
  }

  const action = message.messageType === 'accept'
    ? 'accepted your proposal'
    : message.messageType === 'decline'
      ? 'declined your proposal'
      : message.messageType === 'counter_proposal'
        ? 'counter-proposed new times'
        : 'cancelled your meeting'
  await enqueueContactNotification({
    type: 'a2a_scheduling_update',
    decision: message.messageType === 'counter_proposal' ? 'counter'
      : message.messageType === 'accept' || message.messageType === 'decline' ? message.messageType : 'cancel',
    target: { userId: recipient.user_id, entityId: message.id },
    peerName: sender?.display_name ?? 'A connected agent',
    detail: action,
    ...(message.messageType === 'counter_proposal' ? { proposal } : {}),
    recipient: recipientSettings ?? null,
    source: 'platform_agent',
  })
}

/**
 * Send a message from one agent to another.
 */
export async function sendAgentMessage(
  supabase: SupabaseClient,
  fromAgentId: string,
  toAgentId: string,
  conversationId: string,
  type: AgentMessageType,
  payload: AgentMessagePayload,
  options?: {
    requiresConfirmation?: boolean
    expiresInHours?: number
    idempotencyKey?: string
    trustLevel?: AgentMessage['trustLevel']
    riskPolicy?: AgentMessage['riskPolicy']
    meta?: Record<string, unknown>
  }
): Promise<AgentMessage> {
  const expiresAt = options?.expiresInHours
    ? new Date(Date.now() + options.expiresInHours * 3600000).toISOString()
    : new Date(Date.now() + 72 * 3600000).toISOString() // default 72h expiry

  const { data, error } = await supabase
    .from('agent_messages')
    .insert({
      conversation_id: conversationId,
      from_agent_id: fromAgentId,
      to_agent_id: toAgentId,
      message_type: type,
      payload,
      status: 'pending',
      requires_user_confirmation: options?.requiresConfirmation ?? false,
      expires_at: expiresAt,
      idempotency_key: options?.idempotencyKey ?? null,
      trust_level: options?.trustLevel ?? 'confirm',
      risk_policy: options?.riskPolicy ?? 'static',
      meta: options?.meta ?? {},
    })
    .select()
    .single()

  if (error) throw new Error(`Failed to send agent message: ${error.message}`)

  const message = mapRow(data)
  await notifyMessageRecipient(supabase, message).catch((notificationError) => {
    console.error('[agent.messenger.notify] Failed to enqueue notification', {
      messageId: message.id,
      error: notificationError instanceof Error ? notificationError.message : String(notificationError),
    })
  })
  return message
}

/**
 * Get pending messages for an agent.
 */
export async function getPendingMessages(
  supabase: SupabaseClient,
  agentId: string
): Promise<AgentMessage[]> {
  const { data, error } = await supabase
    .from('agent_messages')
    .select('*')
    .eq('to_agent_id', agentId)
    .eq('status', 'pending')
    .order('created_at', { ascending: true })

  if (error) throw new Error(`Failed to get pending messages: ${error.message}`)

  return (data ?? []).map(mapRow)
}

/**
 * Get the newest messages addressed to an agent, including terminal states.
 * This is the history projection used by mobile; the legacy pending reader
 * remains unchanged for processors.
 */
export async function getRecentMessages(
  supabase: SupabaseClient,
  agentId: string,
  limit = 50,
): Promise<AgentMessage[]> {
  const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 100))
  const { data, error } = await supabase
    .from('agent_messages')
    .select('*')
    .eq('to_agent_id', agentId)
    .order('created_at', { ascending: false })
    .limit(boundedLimit)

  if (error) throw new Error(`Failed to get recent agent messages: ${error.message}`)
  return (data ?? []).map(mapRow)
}

/**
 * Mark a message as processed.
 */
export async function markMessageProcessed(
  supabase: SupabaseClient,
  messageId: string
): Promise<void> {
  const { error } = await supabase
    .from('agent_messages')
    .update({ status: 'processed', updated_at: new Date().toISOString() })
    .eq('id', messageId)

  if (error) throw new Error(`Failed to mark message processed: ${error.message}`)
}

/**
 * Get conversation messages.
 */
export async function getConversationMessages(
  supabase: SupabaseClient,
  conversationId: string
): Promise<AgentMessage[]> {
  const { data, error } = await supabase
    .from('agent_messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })

  if (error) throw new Error(`Failed to get conversation messages: ${error.message}`)

  return (data ?? []).map(mapRow)
}

/**
 * Expire old pending messages.
 */
export async function expireOldMessages(
  supabase: SupabaseClient
): Promise<number> {
  const { data, error } = await supabase
    .from('agent_messages')
    .update({ status: 'expired', updated_at: new Date().toISOString() })
    .eq('status', 'pending')
    .lt('expires_at', new Date().toISOString())
    .select('id')

  if (error) return 0
  return data?.length ?? 0
}

/**
 * Instance wrapper over the functions above, holding one supabase client
 * across calls — lets NegotiationEngine hold `this.messenger` as a uniform
 * collaborator instead of threading `supabase` through every call site.
 */
export class AgentMessenger {
  constructor(private readonly supabase: SupabaseClient) {}

  send(
    fromAgentId: string,
    toAgentId: string,
    conversationId: string,
    type: AgentMessageType,
    payload: AgentMessagePayload,
    options?: Parameters<typeof sendAgentMessage>[6],
  ): Promise<AgentMessage> {
    return sendAgentMessage(this.supabase, fromAgentId, toAgentId, conversationId, type, payload, options)
  }

  getPending(agentId: string): Promise<AgentMessage[]> {
    return getPendingMessages(this.supabase, agentId)
  }

  getRecent(agentId: string, limit?: number): Promise<AgentMessage[]> {
    return getRecentMessages(this.supabase, agentId, limit)
  }

  markProcessed(messageId: string): Promise<void> {
    return markMessageProcessed(this.supabase, messageId)
  }

  getConversation(conversationId: string): Promise<AgentMessage[]> {
    return getConversationMessages(this.supabase, conversationId)
  }

  expireOld(): Promise<number> {
    return expireOldMessages(this.supabase)
  }
}

function mapRow(row: Record<string, unknown>): AgentMessage {
  return {
    id: row.id as string,
    conversationId: row.conversation_id as string,
    fromAgentId: row.from_agent_id as string,
    toAgentId: row.to_agent_id as string,
    messageType: row.message_type as AgentMessageType,
    payload: row.payload as AgentMessagePayload,
    status: row.status as AgentMessage['status'],
    requiresUserConfirmation: row.requires_user_confirmation as boolean,
    userConfirmed: row.user_confirmed as boolean | null,
    expiresAt: row.expires_at as string | null,
    trustLevel: (row.trust_level as AgentMessage['trustLevel']) ?? 'confirm',
    riskPolicy: (row.risk_policy as AgentMessage['riskPolicy']) ?? 'static',
    meta: (row.meta as Record<string, unknown>) ?? {},
    createdAt: row.created_at as string,
  }
}
