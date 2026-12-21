import { sanitizePeerText } from '@/lib/a2a/peerText'

/**
 * Reader for the Clawdentity agent inbox (AGT-017).
 *
 * Messages delivered to POST /api/claw/hooks/agent land in claw_messages.
 * This projects them into the owner's Agent Messages list (GET
 * /api/agent/messages `notifications`) and lets the owner mark them read
 * (PATCH), so nothing sits there unseen. The peer's payload is arbitrary JSON
 * from someone else's agent: only one sanitized line of text is shown, and the
 * raw payload is never passed to the client, so a peer cannot set fields the
 * app acts on (negotiation_id, invitation_id).
 */

export type ClawInboxNotification = {
  id: string
  type: 'agent_message'
  peer_name: string
  summary: string
  created_at: string
  status: 'pending' | 'processed'
  payload: Record<string, unknown>
}

type ClawMessageRow = {
  id: string
  from_did: string
  content_type: string | null
  payload: unknown
  status: string
  created_at: string
}

const TEXT_FIELDS = ['summary', 'text', 'message', 'body', 'title', 'subject'] as const
const SUMMARY_MAX_CHARS = 160

export function summarizeClawPayload(payload: unknown, contentType: string | null): string {
  const record = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {}
  for (const field of TEXT_FIELDS) {
    const value = record[field]
    if (typeof value === 'string') {
      const clean = sanitizePeerText(value, SUMMARY_MAX_CHARS)
      if (clean) return `Sent a message: "${clean}"`
    }
  }
  const kind = typeof record.kind === 'string' ? sanitizePeerText(record.kind, 40) : null
  if (kind) return `Sent a message (${kind})`
  return `Sent a message (${sanitizePeerText(contentType ?? 'application/json', 40)})`
}

export class ClawInboxFeed {
  /**
   * @param readDb  the signed-in owner's client (row-level security: own rows only)
   * @param writeDb service client for marking read; every write is pinned to the owner
   */
  constructor(private readonly readDb: any, private readonly writeDb: () => any) {}

  async list(userId: string, limit = 50): Promise<ClawInboxNotification[]> {
    const { data, error } = await this.readDb
      .from('claw_messages')
      .select('id, from_did, content_type, payload, status, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) {
      console.warn('[agent.messages.claw_inbox_unavailable]', { code: error.code ?? 'UNKNOWN' })
      return []
    }
    const rows = (data ?? []) as ClawMessageRow[]
    if (rows.length === 0) return []

    const peerDids = [...new Set(rows.map((row) => row.from_did))]
    const peerNames = new Map<string, string>()
    const { data: pairs } = await this.readDb
      .from('claw_agent_pairs')
      .select('peer_did, peer_human_name, peer_contact_email')
      .eq('user_id', userId)
      .in('peer_did', peerDids)
    for (const pair of pairs ?? []) {
      const name = pair.peer_human_name ?? pair.peer_contact_email
      if (typeof name === 'string' && name) peerNames.set(String(pair.peer_did), sanitizePeerText(name, 80))
    }

    return rows.map((row) => ({
      id: row.id,
      type: 'agent_message',
      peer_name: peerNames.get(row.from_did) ?? 'Connected agent',
      summary: summarizeClawPayload(row.payload, row.content_type),
      created_at: row.created_at,
      status: row.status === 'received' ? 'pending' : 'processed',
      payload: { protocol: 'claw' },
    }))
  }

  /** Marks one of the owner's inbox messages read. Returns false if it isn't theirs. */
  async markRead(userId: string, id: string): Promise<boolean> {
    const { data, error } = await this.writeDb()
      .from('claw_messages')
      .update({ status: 'processed' })
      .eq('id', id)
      .eq('user_id', userId)
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    return Boolean(data)
  }
}
