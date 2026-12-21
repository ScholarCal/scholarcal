/**
 * How an email sent by someone's agent identifies itself.
 *
 * The line was inconsistent because three places each wrote their own. The
 * assistant's own send/draft routes used the canonical formatter and produced
 * "This message was sent by Ethan's ScholarCal agent."; the A2A email fallback
 * hardcoded a bare "Sent by ScholarCal." with no name at all; and the
 * negotiator rebuilt the possessive inline, which disagrees with the canonical
 * rule for a name ending in "s".
 *
 * So the recipient's experience depended on which code path happened to reach
 * them. This class owns the whole concern instead: one resolved name, one
 * disclosure line, appended exactly once, and any earlier attribution replaced
 * rather than stacked. Every agent-sent email goes through it.
 */

import { formatScholarCalAgentDisclosure, getMailAgentSenderName } from './agentDisclosure'
import { resolveEmailSignature } from './signature'

/** The separator the disclosure sits under, matching what already shipped. */
const SEPARATOR = '--'

/**
 * Any attribution line a previous version of this code could have produced.
 *
 * Matched so it can be removed before the canonical line is appended —
 * otherwise a body that already carried "Sent by ScholarCal." would end with
 * two different claims about who sent it.
 */
const PRIOR_ATTRIBUTION = /^\s*(?:this (?:message|email) was\s+)?sent by\s+.{0,120}?scholarcal(?:\s+agent)?\s*\.?\s*$/i

/** A separator line, kept only when something follows it. */
const SEPARATOR_LINE = /^\s*(?:--+|—+|–+)\s*$/

/**
 * Strips previous attribution, and the separator that introduced it, from the
 * end of a body.
 */
function withoutPriorAttribution(body: string): string {
  const lines = body.split('\n')
  while (lines.length > 0) {
    const last = lines[lines.length - 1]
    if (last.trim() === '' || PRIOR_ATTRIBUTION.test(last) || SEPARATOR_LINE.test(last)) {
      lines.pop()
      continue
    }
    break
  }
  return lines.join('\n')
}

export class AgentMailSignature {
  constructor(private readonly senderName: string | null) {}

  /**
   * The signature for a user id.
   *
   * Background senders — the A2A poller, workflow steps — run with nobody
   * signed in, which is why this resolves from the id rather than a session.
   */
  static async forUser(supabase: unknown, userId: string): Promise<AgentMailSignature> {
    const { resolveSenderNameForUser } = await import('./signature')
    const name = await resolveSenderNameForUser(supabase, userId).catch(() => null)
    return new AgentMailSignature(name)
  }

  /** The signature for an already-loaded auth user. */
  static forAuthUser(user: Parameters<typeof getMailAgentSenderName>[0]): AgentMailSignature {
    return new AgentMailSignature(getMailAgentSenderName(user))
  }

  /** The name emails sign off as, or null when it could not be resolved. */
  get name(): string | null {
    return this.senderName
  }

  /** The one attribution line. Never varies for the same name. */
  get disclosure(): string {
    return formatScholarCalAgentDisclosure(this.senderName)
  }

  /**
   * Prepares a body for sending: resolves the `[Your name]` placeholder,
   * removes any attribution already there, and appends the canonical one.
   *
   * Idempotent — signing an already-signed body leaves it unchanged.
   */
  sign(body: string): string {
    const resolved = resolveEmailSignature(body ?? '', this.senderName)
    const trimmed = withoutPriorAttribution(resolved).trimEnd()
    return `${trimmed}\n\n${SEPARATOR}\n${this.disclosure}`
  }
}
