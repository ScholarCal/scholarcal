/**
 * Approvals the owner answers with one tap (DEV-032..037,
 * docs/spec/device-agents.md).
 *
 * An agent asks before a step that needs the owner's yes. The owner answers
 * once, from any device they are signed in on. Every agent of that owner can
 * then read the answer, so the same job can move to another agent or machine
 * without asking again.
 *
 * Two rules keep that safe:
 *  - An approval covers exactly the action and detail the owner was shown.
 *    Readers get that text back with the answer and must compare it with what
 *    they are about to do. It is never a general yes.
 *  - Only the owner's own signed-in session can answer. No API key and no
 *    machine key can: `decide` is reached only from the session route.
 */
export const APPROVAL_ACTION_MAX = 160
export const APPROVAL_DETAIL_MAX = 2_000
/** Unanswered requests, and answers, stop counting after this long. */
export const APPROVAL_TTL_MS = 24 * 3600_000
/** A requester that will only wait a while may ask for a shorter life, never a longer one. */
export const APPROVAL_MIN_TTL_SECONDS = 60
/** At most this many requests per owner per hour, from all agents together. */
export const APPROVAL_RATE = { limit: 30, windowMs: 3600_000 } as const

export type ApprovalStatus = 'pending' | 'approved' | 'declined' | 'expired'
export type ApprovalSurface = 'ios' | 'android' | 'web' | 'desktop'
export const APPROVAL_SURFACES: readonly ApprovalSurface[] = ['ios', 'android', 'web', 'desktop']

export type ApprovalRow = {
  id: string
  user_id: string
  requested_by_device_id: string | null
  requested_by_label: string | null
  request_id: string
  action: string
  detail: string | null
  status: ApprovalStatus
  decided_via: ApprovalSurface | null
  created_at: string
  expires_at: string
  decided_at: string | null
}

export type PublicApproval = {
  id: string
  status: ApprovalStatus
  /** Exactly what the owner was shown. An approval covers this and nothing else. */
  action: string
  detail: string | null
  requested_by: { device_id: string | null; name: string; conversation_label: string | null }
  created_at: string
  expires_at: string
  decided_at: string | null
}

export interface ApprovalRepository {
  findByRequestId(userId: string, requestId: string): Promise<ApprovalRow | null>
  findById(userId: string, id: string): Promise<ApprovalRow | null>
  countSince(userId: string, since: string): Promise<number>
  insert(row: Omit<ApprovalRow, 'id' | 'decided_via' | 'decided_at'>): Promise<ApprovalRow>
  /** Pending, unexpired requests, oldest first. */
  listPending(userId: string, now: string): Promise<ApprovalRow[]>
  /** Records the answer only while the request is pending and unexpired. */
  decide(userId: string, id: string, now: string, patch: Pick<ApprovalRow, 'status' | 'decided_via' | 'decided_at'>): Promise<ApprovalRow | null>
}

/** Tells the owner's devices that a request is waiting (push), or that it was answered. */
export interface ApprovalNotifier {
  asked(approval: PublicApproval, userId: string): Promise<void>
}

/** DEV-043: ends a request's Live Activity once it is answered or taken back. */
export interface ApprovalActivities {
  ended(userId: string, approvalId: string): Promise<unknown>
}

export interface ApprovalMachineNames {
  listActive(userId: string): Promise<Array<{ id: string; name: string }>>
}

export type ApprovalError = { ok: false; status: number; error: string; message: string }
export type ApprovalResult<T> = { ok: true; value: T } | ApprovalError

const fail = (status: number, error: string, message: string): ApprovalError => ({ ok: false, status, error, message })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,63}$/

function cleanText(value: unknown, max: number, oneLine: boolean): string | null {
  if (typeof value !== 'string') return null
  // Keep new lines and tabs in the detail; drop other control characters.
  let text = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  if (oneLine) text = text.replace(/\s+/g, ' ')
  text = text.trim()
  return text && text.length <= max ? text : null
}

export type ApprovalRequester = { userId: string; device: { id: string; name: string } | null; conversationLabel?: unknown }

export class ApprovalDesk {
  constructor(private readonly deps: { approvals: ApprovalRepository; machines: ApprovalMachineNames; notifier?: ApprovalNotifier; randomId?: () => string; activities?: ApprovalActivities }) {}

  /** DEV-043: the request left the owner's hands; its Live Activity goes. Never fails the request. */
  private async ended(userId: string, id: string) {
    await this.deps.activities?.ended(userId, id).catch(() => undefined)
  }

  private present(row: ApprovalRow, now: Date, names: Map<string, string>): PublicApproval {
    // An answer and an unanswered request both stop counting at expires_at.
    const expired = row.status !== 'declined' && Date.parse(row.expires_at) <= now.getTime()
    return {
      id: row.id,
      status: expired ? 'expired' : row.status,
      action: row.action,
      detail: row.detail,
      requested_by: {
        device_id: row.requested_by_device_id,
        name: (row.requested_by_device_id && names.get(row.requested_by_device_id)) || 'One of your agents',
        conversation_label: row.requested_by_label,
      },
      created_at: row.created_at,
      expires_at: row.expires_at,
      decided_at: row.decided_at,
    }
  }

  private async names(userId: string) {
    return new Map((await this.deps.machines.listActive(userId)).map((d) => [d.id, d.name]))
  }

  /**
   * DEV-032/033: an agent asks the owner. A retried request_id returns the
   * first request and does not notify again.
   */
  async request(requester: ApprovalRequester, input: { action: unknown; detail?: unknown; requestId?: unknown; expiresInSeconds?: unknown }, now: Date): Promise<ApprovalResult<{ approval: PublicApproval; created: boolean }>> {
    const action = cleanText(input.action, APPROVAL_ACTION_MAX, true)
    if (!action) return fail(400, 'INVALID_ACTION', `Say what you want to do in 1 to ${APPROVAL_ACTION_MAX} characters.`)
    const detail = input.detail === undefined || input.detail === null || input.detail === '' ? null : cleanText(input.detail, APPROVAL_DETAIL_MAX, false)
    if (input.detail !== undefined && input.detail !== null && input.detail !== '' && !detail) return fail(400, 'INVALID_DETAIL', `detail can be at most ${APPROVAL_DETAIL_MAX} characters.`)
    if (input.requestId !== undefined && (typeof input.requestId !== 'string' || !UUID.test(input.requestId))) return fail(400, 'INVALID_REQUEST_ID', 'request_id must be a UUID.')
    const life = input.expiresInSeconds
    if (life !== undefined && life !== null && (typeof life !== 'number' || !Number.isInteger(life) || life < APPROVAL_MIN_TTL_SECONDS || life * 1000 > APPROVAL_TTL_MS)) {
      return fail(400, 'INVALID_EXPIRY', `expires_in_seconds must be a whole number from ${APPROVAL_MIN_TTL_SECONDS} to ${APPROVAL_TTL_MS / 1000}.`)
    }
    const ttlMs = typeof life === 'number' ? life * 1000 : APPROVAL_TTL_MS
    const names = await this.names(requester.userId)
    const requestId = (input.requestId as string | undefined) ?? this.deps.randomId?.() ?? crypto.randomUUID()
    const existing = await this.deps.approvals.findByRequestId(requester.userId, requestId)
    if (existing) {
      // The same id must mean the same request: an approval never stretches to new text.
      if (existing.action !== action || (existing.detail ?? null) !== detail) return fail(409, 'REQUEST_ID_IN_USE', 'This request_id was used for a different request. Use a new one.')
      return { ok: true, value: { approval: this.present(existing, now, names), created: false } }
    }
    const recent = await this.deps.approvals.countSince(requester.userId, new Date(now.getTime() - APPROVAL_RATE.windowMs).toISOString())
    if (recent >= APPROVAL_RATE.limit) return fail(429, 'RATE_LIMITED', `That is ${APPROVAL_RATE.limit} approval requests in an hour. Try again later.`)
    const label = typeof requester.conversationLabel === 'string' && LABEL.test(requester.conversationLabel.trim()) ? requester.conversationLabel.trim() : null
    const row = await this.deps.approvals.insert({
      user_id: requester.userId,
      requested_by_device_id: requester.device?.id ?? null,
      requested_by_label: label,
      request_id: requestId,
      action,
      detail,
      status: 'pending',
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + ttlMs).toISOString(),
    })
    const approval = this.present(row, now, names)
    // The request stands even when no device could be reached: it also shows in the app.
    await this.deps.notifier?.asked(approval, requester.userId).catch(() => undefined)
    return { ok: true, value: { approval, created: true } }
  }

  /** DEV-035: any of the owner's agents reads the answer, with the exact text it covers. */
  async get(userId: string, id: string, now: Date): Promise<ApprovalResult<PublicApproval>> {
    const row = UUID.test(id) ? await this.deps.approvals.findById(userId, id) : null
    if (!row) return fail(404, 'NOT_FOUND', 'No such approval request.')
    return { ok: true, value: this.present(row, now, await this.names(userId)) }
  }

  /**
   * DEV-040: the machine that asked takes its own unanswered request back,
   * because nothing will run for it any more (the job ended, or it stopped
   * waiting). The owner is then never left approving something that does
   * nothing. An answer already given stays as it is.
   */
  async withdraw(requester: ApprovalRequester, id: string, now: Date): Promise<ApprovalResult<PublicApproval>> {
    const row = UUID.test(id) ? await this.deps.approvals.findById(requester.userId, id) : null
    if (!row) return fail(404, 'NOT_FOUND', 'No such approval request.')
    if (!requester.device || row.requested_by_device_id !== requester.device.id) return fail(403, 'NOT_YOUR_REQUEST', 'Only the machine that asked can take a request back.')
    const names = await this.names(requester.userId)
    if (row.status !== 'pending') return { ok: true, value: this.present(row, now, names) }
    const withdrawn = await this.deps.approvals.decide(requester.userId, id, now.toISOString(), { status: 'expired', decided_via: null, decided_at: now.toISOString() })
    if (withdrawn) await this.ended(requester.userId, id)
    return { ok: true, value: this.present(withdrawn ?? (await this.deps.approvals.findById(requester.userId, id)) ?? row, now, names) }
  }

  /** What is waiting for the owner, oldest first. */
  async pending(userId: string, now: Date): Promise<PublicApproval[]> {
    const rows = await this.deps.approvals.listPending(userId, now.toISOString())
    const names = await this.names(userId)
    return rows.map((row) => this.present(row, now, names))
  }

  /**
   * DEV-034: the owner's answer. Callers MUST have authenticated the owner's
   * own session; this is never reachable with an API key or a machine key.
   * The first answer stands; a second one changes nothing.
   */
  async decide(userId: string, id: string, input: { decision: unknown; via?: unknown }, now: Date): Promise<ApprovalResult<PublicApproval>> {
    if (input.decision !== 'approve' && input.decision !== 'decline') return fail(400, 'INVALID_DECISION', 'decision must be approve or decline.')
    const via = APPROVAL_SURFACES.includes(input.via as ApprovalSurface) ? (input.via as ApprovalSurface) : 'web'
    const row = UUID.test(id) ? await this.deps.approvals.findById(userId, id) : null
    if (!row) return fail(404, 'NOT_FOUND', 'No such approval request.')
    const names = await this.names(userId)
    if (row.status === 'expired') return fail(410, 'EXPIRED', 'This request is no longer waiting for an answer. The agent has to ask again.')
    if (row.status !== 'pending') return fail(409, 'ALREADY_ANSWERED', `You already answered this one: ${row.status}.`)
    if (Date.parse(row.expires_at) <= now.getTime()) return fail(410, 'EXPIRED', 'This request expired before it was answered. The agent has to ask again.')
    const decided = await this.deps.approvals.decide(userId, id, now.toISOString(), {
      status: input.decision === 'approve' ? 'approved' : 'declined', decided_via: via, decided_at: now.toISOString(),
    })
    if (!decided) return fail(409, 'ALREADY_ANSWERED', 'You already answered this one.')
    await this.ended(userId, id)
    return { ok: true, value: this.present(decided, now, names) }
  }
}
