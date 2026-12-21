import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { currentAgentFeature, type AgentFeature } from '@/lib/integrations/googleMcp/origin'
import { sendUserMail, type MailUser, type SendUserMailResult } from '@/lib/mail/sendUserMail'

/**
 * Mail an AI step wrote waits here for the owner's Send click (SEC-013).
 *
 * Google's Workspace rules treat a send that a model decides on as the model
 * acting, and Gmail's MCP server has no send tool at all. So nothing an agent
 * composes leaves ScholarCal on its own: it is held, shown to the owner whole,
 * and sent only when the owner presses Send. That press is the owner's own
 * act, so the send then runs on the ordinary Gmail client through sendUserMail.
 */
export type HeldEmailStatus = 'pending' | 'sending' | 'sent' | 'discarded' | 'failed'

export type HeldEmailDraft = {
  provider: 'google' | 'microsoft'
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
  /** Shown to the owner (e.g. which workflow wrote it). Never used to address mail. */
  context?: Record<string, unknown>
}

export type HeldEmail = {
  id: string
  userId: string
  source: AgentFeature
  provider: 'google' | 'microsoft'
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  context: Record<string, unknown>
  status: HeldEmailStatus
  providerMessageId: string | null
  error: string | null
  createdAt: string
  decidedAt: string | null
  expiresAt: string
}

export interface HeldEmailRepository {
  insert(userId: string, source: AgentFeature, draft: HeldEmailDraft): Promise<HeldEmail>
  listPending(userId: string): Promise<HeldEmail[]>
  /** Moves one pending, unexpired email to `sending`. Null when another click already took it. */
  claim(userId: string, id: string): Promise<HeldEmail | null>
  settle(userId: string, id: string, patch: { status: HeldEmailStatus; providerMessageId?: string | null; error?: string | null }): Promise<void>
  /** Discards one pending email. False when it is no longer pending. */
  discard(userId: string, id: string): Promise<boolean>
}

type Row = {
  id: string; user_id: string; source: AgentFeature; provider: 'google' | 'microsoft'
  to_recipients: string[]; cc_recipients: string[] | null; bcc_recipients: string[] | null
  subject: string; body: string; context: Record<string, unknown> | null; status: HeldEmailStatus
  provider_message_id: string | null; error: string | null
  created_at: string; decided_at: string | null; expires_at: string
}

function fromRow(row: Row): HeldEmail {
  return {
    id: row.id,
    userId: row.user_id,
    source: row.source,
    provider: row.provider,
    to: row.to_recipients,
    cc: row.cc_recipients ?? [],
    bcc: row.bcc_recipients ?? [],
    subject: row.subject,
    body: row.body,
    context: row.context ?? {},
    status: row.status,
    providerMessageId: row.provider_message_id,
    error: row.error,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    expiresAt: row.expires_at,
  }
}

export class SupabaseHeldEmailRepository implements HeldEmailRepository {
  constructor(private readonly db: { from(table: string): any }) {}
  private get table() { return this.db.from('held_agent_emails') }

  async insert(userId: string, source: AgentFeature, draft: HeldEmailDraft) {
    const { data, error } = await this.table.insert({
      user_id: userId,
      source,
      provider: draft.provider,
      to_recipients: draft.to,
      cc_recipients: draft.cc ?? [],
      bcc_recipients: draft.bcc ?? [],
      subject: draft.subject,
      body: draft.body,
      context: draft.context ?? {},
    }).select('*').single()
    if (error || !data) throw new Error(`held email insert: ${error?.message ?? 'no row'}`)
    return fromRow(data as Row)
  }

  async listPending(userId: string) {
    const { data, error } = await this.table.select('*')
      .eq('user_id', userId)
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) throw new Error(`held email list: ${error.message ?? 'database error'}`)
    return ((data ?? []) as Row[]).map(fromRow)
  }

  async claim(userId: string, id: string) {
    const { data, error } = await this.table.update({ status: 'sending', decided_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString())
      .select('*')
      .maybeSingle()
    if (error) throw new Error(`held email claim: ${error.message ?? 'database error'}`)
    return data ? fromRow(data as Row) : null
  }

  async settle(userId: string, id: string, patch: { status: HeldEmailStatus; providerMessageId?: string | null; error?: string | null }) {
    const { error } = await this.table.update({
      status: patch.status,
      provider_message_id: patch.providerMessageId ?? null,
      error: patch.error ? patch.error.slice(0, 500) : null,
      decided_at: new Date().toISOString(),
    }).eq('id', id).eq('user_id', userId)
    if (error) throw new Error(`held email update: ${error.message ?? 'database error'}`)
  }

  async discard(userId: string, id: string) {
    const { data, error } = await this.table.update({ status: 'discarded', decided_at: new Date().toISOString() })
      .eq('id', id).eq('user_id', userId).eq('status', 'pending')
      .select('id').maybeSingle()
    if (error) throw new Error(`held email discard: ${error.message ?? 'database error'}`)
    return Boolean(data)
  }
}

export type HeldEmailSendOutcome =
  | { status: 'sent'; email: HeldEmail; providerMessageId: string | null }
  | { status: 'not_pending' }
  | { status: 'not_sent'; httpStatus: number; body: Record<string, unknown> }
  | { status: 'failed'; httpStatus: number; body: Record<string, unknown> }

type MailSender = (args: { supabase: any; user: MailUser; input: Parameters<typeof sendUserMail>[0]['input'] }) => Promise<SendUserMailResult>

export const MAX_PENDING_HELD_EMAILS = 25

export class HeldEmailLimitError extends Error {
  readonly code = 'HELD_EMAIL_LIMIT'
  constructor() {
    super(`${MAX_PENDING_HELD_EMAILS} emails are already waiting for the owner's Send. Nothing more can be held until some are sent or discarded.`)
    this.name = 'HeldEmailLimitError'
  }
}

const heldRecipients = z.array(z.string().email()).min(1)

function validHeldHeaders(draft: HeldEmailDraft): boolean {
  return draft.to.length > 0
    && heldRecipients.safeParse([...draft.to, ...(draft.cc ?? []), ...(draft.bcc ?? [])]).success
    && !/[\r\n]/.test(draft.subject)
}

export class HeldEmailDesk {
  constructor(
    private readonly emails: HeldEmailRepository,
    private readonly sendMail: MailSender = sendUserMail,
    private readonly mailDb: () => any = () => createAdminClient(),
  ) {}

  async hold(userId: string, source: AgentFeature, draft: HeldEmailDraft): Promise<HeldEmail> {
    if (!validHeldHeaders(draft)) throw new Error('Invalid held email recipients or subject')
    // An agent can write faster than anyone reads: past this many unanswered
    // emails it has to wait for the owner to catch up.
    const waiting = await this.emails.listPending(userId)
    if (waiting.length >= MAX_PENDING_HELD_EMAILS) throw new HeldEmailLimitError()
    return this.emails.insert(userId, source, draft)
  }

  pending(userId: string): Promise<HeldEmail[]> {
    return this.emails.listPending(userId)
  }

  /**
   * The owner's Send click. Claims the email first so a double click, a
   * second tab or a retried request can never send it twice.
   */
  async send(user: MailUser, id: string): Promise<HeldEmailSendOutcome> {
    const email = await this.emails.claim(user.id, id)
    if (!email) return { status: 'not_pending' }
    if (!validHeldHeaders(email)) {
      const error = 'Invalid held email recipients or subject'
      await this.emails.settle(user.id, id, { status: 'failed', error })
      return { status: 'failed', httpStatus: 422, body: { error } }
    }

    if (email.source === 'a2a_fallback') {
      const deadline = email.context.send_before
      if (typeof deadline !== 'number' || !Number.isFinite(deadline) || deadline <= Date.now()) {
        const error = 'These meeting times are no longer available. Generate fresh times before sending.'
        await this.emails.settle(user.id, id, { status: 'failed', error })
        return { status: 'failed', httpStatus: 409, body: { error } }
      }
    }

    const result = await this.sendMail({
      supabase: this.mailDb(),
      user,
      input: { provider: email.provider, to: email.to, cc: email.cc, bcc: email.bcc, subject: email.subject, body: email.body },
    })
    if (result.status === 200) {
      const providerMessageId = typeof result.body.messageId === 'string' ? result.body.messageId : null
      await this.emails.settle(user.id, id, { status: 'sent', providerMessageId })
      return { status: 'sent', email, providerMessageId }
    }
    const message = typeof result.body.message === 'string' ? result.body.message
      : typeof result.body.error === 'string' ? result.body.error : `send failed (${result.status})`
    // These answers come before any provider call, so the mail did not go
    // out: put it back so the owner can fix the cause (reconnect, upgrade)
    // and press Send again. A provider failure might have sent it, so that
    // one is final, and the owner is told to check Sent.
    if (result.status < 500 || result.status === 503) {
      await this.emails.settle(user.id, id, { status: 'pending', error: message })
      return { status: 'not_sent', httpStatus: result.status, body: result.body }
    }
    await this.emails.settle(user.id, id, { status: 'failed', error: message })
    return { status: 'failed', httpStatus: result.status, body: result.body }
  }

  discard(userId: string, id: string): Promise<boolean> {
    return this.emails.discard(userId, id)
  }
}

let defaultDesk: HeldEmailDesk | null = null
export function heldEmailDesk(): HeldEmailDesk {
  defaultDesk ??= new HeldEmailDesk(new SupabaseHeldEmailRepository(createAdminClient() as any))
  return defaultDesk
}

/**
 * The gate every send path calls before it sends. When an AI step is the one
 * sending, the mail is held and returned; the caller must then not send.
 * Returns null for the owner's own sends, which go out as before.
 */
export async function holdIfAgentDriven(
  userId: string,
  draft: HeldEmailDraft,
  desk: Pick<HeldEmailDesk, 'hold'> = heldEmailDesk(),
): Promise<HeldEmail | null> {
  const feature = currentAgentFeature()
  if (!feature) return null
  return desk.hold(userId, feature, draft)
}

export const HELD_EMAIL_NOTICE = 'Waiting for you to press Send in ScholarCal.'
