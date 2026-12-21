import type { PushPayload } from '@/lib/notifications/deliverPush'
import type { PublicApproval } from './approvals'

/** The category the iPhone app registers with Approve and Decline buttons (DEV-036). */
export const APPROVAL_PUSH_KIND = 'agent_approval'

/** DEV-043: where the hidden Approve / Decline buttons are. */
export const APPROVAL_PUSH_BUTTON_HINT = 'Hold or swipe down for Approve / Decline'

/** The longest detail a notification shows in full. */
export const APPROVAL_PUSH_DETAIL_MAX = 240

/**
 * DEV-036: what the owner sees on the lock screen. The title says who asks,
 * the body is the exact action (and the start of the detail) they are
 * answering. It is a time-sensitive notification, so a Focus or Do Not
 * Disturb does not hide it, and it leaves the phone when the request expires.
 */
export function approvalPush(approval: PublicApproval): PushPayload {
  const whole = !approval.detail || approval.detail.length <= APPROVAL_PUSH_DETAIL_MAX
  const detail = approval.detail ? `\n${whole ? approval.detail : approval.detail.slice(0, APPROVAL_PUSH_DETAIL_MAX - 3).trimEnd() + '…'}` : ''
  return {
    title: `${approval.requested_by.name} asks to go ahead`,
    // DEV-043: iOS shows the buttons only on a long press or a pull-down.
    body: `${approval.action}${detail}\n${APPROVAL_PUSH_BUTTON_HINT}`,
    data: {
      kind: APPROVAL_PUSH_KIND,
      approval_id: approval.id,
      expires_at: approval.expires_at,
      // DEV-036: only when the notification shows everything may its buttons
      // answer. Otherwise a button opens the full question in the app.
      whole_text: whole ? '1' : '0',
      deep_link: `scholarcal://approvals/${approval.id}`,
      // One notification per request, even if delivery is retried.
      notification_job_id: `approval-${approval.id}`,
    },
  }
}
