/**
 * Agent inbox limits for `POST /api/claw/hooks/agent` (AGT-016).
 *
 * Nothing in the app reads `claw_messages` yet, so without limits a paired
 * peer could fill it forever. Two rules keep it bounded:
 *  - each sending agent may deliver at most `maxPerSenderPerWindow` messages
 *    in a rolling window (default 30 per hour), counted across recipients;
 *  - messages older than `retentionDays` (default 7, the same as the guest
 *    agent network relay) are deleted for the recipient on every delivery.
 *
 * Both rules use the existing table and index, so no migration is needed.
 */

export type ClawInboxLimits = {
  maxPerSenderPerWindow: number
  windowMs: number
  retentionDays: number
}

export const DEFAULT_CLAW_INBOX_LIMITS: ClawInboxLimits = {
  maxPerSenderPerWindow: 30,
  windowMs: 60 * 60 * 1000,
  retentionDays: 7,
}

export type SenderBudget =
  | { ok: true }
  | { ok: false; reason: 'RATE_LIMITED'; retryAfterSeconds: number }
  | { ok: false; reason: 'UNAVAILABLE' }

export class ClawInboxPolicy {
  constructor(
    private readonly db: any,
    private readonly limits: ClawInboxLimits = DEFAULT_CLAW_INBOX_LIMITS,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Counts this sender's recent deliveries. Fails closed if the count can't be read. */
  async checkSenderBudget(fromDid: string): Promise<SenderBudget> {
    const count = await this.countRecent(fromDid)
    if (count === null) return { ok: false, reason: 'UNAVAILABLE' }
    return count >= this.limits.maxPerSenderPerWindow ? this.limited() : { ok: true }
  }

  /**
   * Re-checks after a message was stored. Two deliveries can pass
   * checkSenderBudget at the same time; if the stored count is now over the
   * limit, our own row is removed and the caller answers 429. If the recount
   * can't be read, our row is removed too and the caller answers 503, so an
   * unchecked message is never kept. Concurrent senders may both be turned
   * away, but the cap is not exceeded. (Full atomicity would need a database
   * function, i.e. a migration.)
   */
  async confirmAfterInsert(fromDid: string, messageId: string): Promise<SenderBudget> {
    const count = await this.countRecent(fromDid)
    if (count !== null && count <= this.limits.maxPerSenderPerWindow) return { ok: true }
    await this.removeMessage(messageId)
    return count === null ? { ok: false, reason: 'UNAVAILABLE' } : this.limited()
  }

  private async removeMessage(messageId: string): Promise<void> {
    try {
      const { error } = await this.db.from('claw_messages').delete().eq('id', messageId)
      if (error) console.error('[claw.inbox.rollback_failed]', { messageId, code: error.code ?? 'UNKNOWN' })
    } catch (error) {
      console.error('[claw.inbox.rollback_failed]', { messageId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private limited(): SenderBudget {
    return { ok: false, reason: 'RATE_LIMITED', retryAfterSeconds: Math.ceil(this.limits.windowMs / 1000) }
  }

  private async countRecent(fromDid: string): Promise<number | null> {
    const since = new Date(this.now().getTime() - this.limits.windowMs).toISOString()
    try {
      const { count, error } = await this.db
        .from('claw_messages')
        .select('id', { count: 'exact', head: true })
        .eq('from_did', fromDid)
        .gte('created_at', since)
      return error || typeof count !== 'number' ? null : count
    } catch {
      return null
    }
  }

  /** Deletes the recipient's messages past the retention window. Best effort. */
  async expireOldMessages(userId: string): Promise<void> {
    const cutoff = new Date(this.now().getTime() - this.limits.retentionDays * 86_400_000).toISOString()
    try {
      const { error } = await this.db
        .from('claw_messages')
        .delete()
        .eq('user_id', userId)
        .lt('created_at', cutoff)
      if (error) console.warn('[claw.inbox.expire]', { code: error.code ?? 'UNKNOWN' })
    } catch {
      // Expiry must never block a delivery.
    }
  }
}
