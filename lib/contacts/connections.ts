import type { SupabaseClient, User } from '@supabase/supabase-js'
import { getOrProvisionPlatformAgent } from '@/lib/claw/platformAgent'
import { resolveUserDisplayName } from '@/lib/auth/authUser'

export const CONTACT_REQUEST_STATUSES = ['pending', 'accepted', 'declined', 'cancelled'] as const

export type ContactRequestStatus = (typeof CONTACT_REQUEST_STATUSES)[number]

export type ContactRequestRow = {
  id: string
  requester_user_id: string
  recipient_user_id: string
  requester_name: string
  requester_email: string
  recipient_name: string
  recipient_email: string
  status: ContactRequestStatus
  created_at: string
  responded_at: string | null
}

export type ContactRequestView = {
  id: string
  direction: 'incoming' | 'outgoing'
  peer: { name: string; email: string }
  status: ContactRequestStatus
  created_at: string
  responded_at: string | null
}

export type ContactConnectionRow = {
  id: string
  user_a_id: string
  user_b_id: string
  source_request_id: string | null
  status: 'active' | 'revoked'
  created_at: string
  updated_at: string
  revoked_at: string | null
}

export type ContactConnectionView = {
  id: string
  peer: { name: string; email: string }
  status: 'active' | 'revoked'
  agent_pairing: 'active' | 'revoked'
  created_at: string
  revoked_at: string | null
}

export function toContactRequestView(row: ContactRequestRow, userId: string): ContactRequestView {
  const incoming = row.recipient_user_id === userId
  return {
    id: row.id,
    direction: incoming ? 'incoming' : 'outgoing',
    peer: incoming
      ? { name: row.requester_name, email: row.requester_email }
      : { name: row.recipient_name, email: row.recipient_email },
    status: row.status,
    created_at: row.created_at,
    responded_at: row.responded_at,
  }
}

export function toContactConnectionView(
  row: ContactConnectionRow,
  sourceRequest: ContactRequestRow,
  userId: string,
): ContactConnectionView {
  const userWasRecipient = sourceRequest.recipient_user_id === userId
  return {
    id: row.id,
    peer: userWasRecipient
      ? { name: sourceRequest.requester_name, email: sourceRequest.requester_email }
      : { name: sourceRequest.recipient_name, email: sourceRequest.recipient_email },
    status: row.status,
    agent_pairing: row.status === 'active' ? 'active' : 'revoked',
    created_at: row.created_at,
    revoked_at: row.revoked_at,
  }
}

/**
 * Provision both ScholarCal-owned platform agents before the database accepts
 * the request. The acceptance RPC validates the DIDs against their owners and
 * writes both ordered Clawdentity trust rows atomically with the connection.
 */
export async function provisionInternalContactPair(input: {
  serviceDb: SupabaseClient
  requester: User
  recipient: User
  registryHost?: string
  registryOrigin?: string
}) {
  const config = { host: input.registryHost ?? 'scholarcal.com' }
  const [requesterAgent, recipientAgent] = await Promise.all([
    getOrProvisionPlatformAgent({
      db: input.serviceDb,
      serviceDb: input.serviceDb,
      userId: input.requester.id,
      displayName: `${resolveUserDisplayName(input.requester)}'s Agent`,
      config,
    }),
    getOrProvisionPlatformAgent({
      db: input.serviceDb,
      serviceDb: input.serviceDb,
      userId: input.recipient.id,
      displayName: `${resolveUserDisplayName(input.recipient)}'s Agent`,
      config,
    }),
  ])

  return {
    requesterAgent,
    recipientAgent,
    proxyOrigin: input.registryOrigin ?? `https://${config.host}`,
  }
}
