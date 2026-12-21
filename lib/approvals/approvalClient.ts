/**
 * DEV-039: the owner answers an agent's request on the computer they are
 * using (the website and the desktop app). Pure rules, shared by the screen
 * and its tests; the phone's copy is mobile/src/lib/approvals.ts.
 */
import type { PublicApproval } from './approvals'

export type ApprovalDecision = 'approve' | 'decline'
export type WaitingApproval = Pick<PublicApproval, 'id' | 'action' | 'detail' | 'requested_by' | 'created_at' | 'expires_at'>

/** How often an open ScholarCal window asks whether anything is waiting. */
export const APPROVAL_POLL_MS = 15_000

/** The request to show: the oldest one the owner has not set aside in this window. */
export function approvalToShow<T extends { id: string }>(waiting: T[], setAside: ReadonlySet<string>): T | undefined {
  return waiting.find(item => !setAside.has(item.id))
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** Requests still waiting. Null means "could not tell", so the screen keeps what it shows. */
export async function loadWaitingApprovals(fetchImpl: Fetch): Promise<WaitingApproval[] | null> {
  try {
    const res = await fetchImpl('/api/approvals', { credentials: 'include', cache: 'no-store' })
    if (res.status === 401) return []
    if (!res.ok) return null
    const body = await res.json()
    return Array.isArray(body?.approvals) ? body.approvals : []
  } catch { return null }
}

export type AnswerOutcome = 'sent' | 'gone' | 'failed'

/**
 * Sends the owner's answer with their own signed-in session (DEV-034).
 * `gone` means it was already answered elsewhere or has expired.
 */
export async function sendApprovalAnswer(fetchImpl: Fetch, id: string, decision: ApprovalDecision): Promise<AnswerOutcome> {
  try {
    const res = await fetchImpl(`/api/approvals/${encodeURIComponent(id)}`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, via: 'web' }),
    })
    if (res.ok) return 'sent'
    return [404, 409, 410].includes(res.status) ? 'gone' : 'failed'
  } catch { return 'failed' }
}

/**
 * What a computer's companion is told about a waiting request: enough to say
 * who asks and what for. The specifics stay in the signed-in app, where the
 * owner reads them before answering.
 */
export function waitingApprovalNote(approval: WaitingApproval): { id: string; action: string; requested_by: string; requested_by_device_id: string | null; expires_at: string } {
  return { id: approval.id, action: approval.action, requested_by: approval.requested_by.name, requested_by_device_id: approval.requested_by.device_id, expires_at: approval.expires_at }
}
