/**
 * DEV-036/037: approvals the owner answers on the phone.
 *
 * Kept free of Capacitor and React imports so the rules can be tested in node.
 */

export type PendingApproval = {
  id: string
  status: 'pending' | 'approved' | 'declined' | 'expired'
  action: string
  detail: string | null
  requested_by: { device_id: string | null; name: string; conversation_label: string | null }
  created_at: string
  expires_at: string
}

export type ApprovalDecision = 'approve' | 'decline'

/** The notification's buttons, as AppDelegate.swift registers them. */
export const APPROVAL_ACTIONS: Record<string, ApprovalDecision> = { APPROVE: 'approve', DECLINE: 'decline' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * What a tap on an approval notification means. A button gives a decision when
 * the notification showed the whole request; a tap on the notification itself,
 * or a button on a shortened one, gives none and the app shows the question.
 * Anything that is not an approval notification gives null.
 */
export function approvalTapFromPush(actionId: string | undefined, data: Record<string, unknown> | undefined): { id: string; decision: ApprovalDecision | null } | null {
  // APNs custom fields are nested under `data`; FCM already provides a flat map.
  if (data?.data && typeof data.data === 'object') data = { ...data, ...(data.data as Record<string, unknown>) }
  if (data?.kind !== 'agent_approval' || typeof data.approval_id !== 'string' || !UUID.test(data.approval_id)) return null
  // A button answers only when the notification showed the whole request.
  // If part of the detail was cut off, the owner reads it in the app first.
  const whole = data.whole_text === '1' || data.whole_text === 1 || data.whole_text === true
  return { id: data.approval_id, decision: (whole && actionId && APPROVAL_ACTIONS[actionId]) || null }
}

/**
 * Which waiting request the sheet shows: the one whose notification the owner
 * tapped, else the oldest. Requests set aside with the close button are skipped.
 */
export function approvalToShow<T extends { id: string }>(waiting: T[], setAside: ReadonlySet<string>, tapped: string | null): T | undefined {
  const open = waiting.filter(item => !setAside.has(item.id))
  return open.find(item => item.id === tapped) ?? open[0]
}

type Request = <T>(path: string, init?: RequestInit) => Promise<T>

export async function loadPendingApprovals(request: Request): Promise<PendingApproval[]> {
  const { approvals } = await request<{ approvals: PendingApproval[] }>('/api/approvals')
  return Array.isArray(approvals) ? approvals : []
}

export async function answerApproval(request: Request, id: string, decision: ApprovalDecision, via: 'ios' | 'android' | 'web'): Promise<void> {
  await request(`/api/approvals/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ decision, via }) })
}

/**
 * DEV-043: the Approve / Decline buttons on an approval's Live Activity open
 * scholarcal://approvals/{id}. They only OPEN the request (decision null):
 * any web page can open a scholarcal:// link, so a link must never answer.
 */
export function approvalTapFromLink(url: string): ApprovalTap | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'scholarcal:' || parsed.hostname !== 'approvals') return null
  const id = parsed.pathname.replace(/^\/+|\/+$/g, '')
  return UUID.test(id) ? { id: id.toLowerCase(), decision: null } : null
}

/** Window event the native layer fires when a notification button was tapped. */
export const APPROVAL_TAP_EVENT = 'scholarcal:approval-tap'

export type ApprovalTap = { id: string; decision: ApprovalDecision | null }

/**
 * A button tapped while the app was closed arrives before the screen that
 * answers it exists. The tap waits here until that screen takes it.
 */
const waitingTaps: ApprovalTap[] = []
export function holdApprovalTap(tap: ApprovalTap) { waitingTaps.push(tap) }
export function takeApprovalTaps(): ApprovalTap[] { return waitingTaps.splice(0) }
