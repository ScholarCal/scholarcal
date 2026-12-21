import type { SupabaseClient } from '@supabase/supabase-js'
import type { A2ATask } from '../types'

export type PairedRecipient = {
  userId: string
  localDid: string
  peerDid: string
  pairId: string
  peerProxyOrigin: string | null
  peerContactEmail: string | null
  peerHumanName?: string | null
}

export type SkillHandlerContext = {
  db: SupabaseClient
  recipient: PairedRecipient
}

/**
 * One class per A2A inbound skill type, replacing a plain switch dispatch.
 * Polymorphism: receiveInboundSkillRequest doesn't know or care which
 * concrete skill it's running — it just calls handle().
 */
export interface SkillHandler<TRequest extends { skill: string }> {
  readonly skill: TRequest['skill']
  handle(request: TRequest, messageId: string, context: SkillHandlerContext): Promise<A2ATask>
}
