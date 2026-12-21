/**
 * Shared pending-message processor for an agent. Used by the cron route
 * (/api/agent/process) and piggybacked on the recipient's poll so incoming
 * meeting proposals negotiate hands-free: high-confidence slots auto-accept,
 * conflicts auto-counter, ambiguous ones flip requires_user_confirmation and
 * surface as accept/decline cards.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { AgentMessenger } from './messenger'
import { NegotiationEngine, type ProcessResult } from './negotiator'

export type ProcessedMessage = { messageId: string } & ProcessResult

export async function processPendingForAgent(
  supabase: SupabaseClient,
  agentId: string,
  options: {
    limit?: number
    processor?: (supabase: SupabaseClient, agentId: string, messageId: string) => Promise<ProcessResult>
  } = {},
): Promise<ProcessedMessage[]> {
  const limit = options.limit ?? 10
  const processor = options.processor
    ?? ((db, agentIdArg, messageId) => new NegotiationEngine(db).processIncomingMessage(agentIdArg, messageId))

  const messages = await new AgentMessenger(supabase).getPending(agentId)
  const results: ProcessedMessage[] = []

  for (const msg of messages.slice(0, limit)) {
    try {
      const result = await processor(supabase, agentId, msg.id)
      results.push({ messageId: msg.id, ...result })
    } catch (err) {
      results.push({
        messageId: msg.id,
        action: 'error',
        response: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return results
}
