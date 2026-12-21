/**
 * DEV-043: an agent's approval request also starts a Live Activity on the
 * owner's iPhones (iOS 17.2+), so Approve and Decline are in view on the Lock
 * Screen and in the Dynamic Island without a long press. It reuses the
 * countdown banner's ActivityKit type and push-to-start token (NTF-017/021):
 * the activity is `approval-<id>`, and the widget draws it as a request.
 *
 * Its buttons open the request in the app, which answers with the owner's own
 * sign-in (DEV-034); nothing on the Lock Screen answers by itself. The
 * activity ends when the request is answered or taken back (a push to its
 * update token), and goes stale at the request's expiry.
 */
import { appleDate } from '../../supabase/functions/_shared/liveActivity'
import type { PublicApproval } from './approvals'

export const APPROVAL_ACTIVITY_PREFIX = 'approval-'
export const approvalActivityId = (approvalId: string) => `${APPROVAL_ACTIVITY_PREFIX}${approvalId}`

const unix = (ms: number) => Math.floor(ms / 1000)

function contentState(approval: PublicApproval, now: number) {
  const expires = Date.parse(approval.expires_at)
  return {
    title: approval.action.slice(0, 160),
    starts: appleDate(expires),
    pinnedAt: appleDate(Math.min(now, expires)),
    from: approval.requested_by.name.slice(0, 64),
  }
}

export function approvalActivityStartPayload(approval: PublicApproval, now: number) {
  return {
    aps: {
      timestamp: unix(now),
      event: 'start',
      'content-state': contentState(approval, now),
      'attributes-type': 'NextEventAttributes',
      attributes: { eventID: approvalActivityId(approval.id) },
      // ActivityKit lights a push-started activity up with this alert.
      alert: { title: `${approval.requested_by.name.slice(0, 64)} asks to go ahead`, body: approval.action.slice(0, 160) },
      'stale-date': unix(Date.parse(approval.expires_at)),
    },
  }
}

export function approvalActivityEndPayload(now: number) {
  return {
    aps: {
      timestamp: unix(now),
      event: 'end',
      // Required by ActivityKit on an end; the widget hides the buttons once dismissed.
      'content-state': { title: 'Answered', starts: appleDate(now), pinnedAt: appleDate(now) },
      'dismissal-date': unix(now),
    },
  }
}

export type LiveActivitySender = (token: string, payload: unknown, expiresAt?: number) => Promise<{ ok: boolean; retireToken?: boolean }>
type Db = { from(table: string): any }

async function retire(db: Db, userId: string, token: string) {
  await db.from('live_activity_tokens').update({ enabled: false }).eq('user_id', userId).eq('token', token)
}

/** Starts the request's activity on every iPhone with a push-to-start token. Never throws. */
export async function startApprovalActivity(db: Db, send: LiveActivitySender, userId: string, approval: PublicApproval, now: number): Promise<number> {
  try {
    const { data, error } = await db.from('live_activity_tokens').select('token')
      .eq('user_id', userId).eq('kind', 'push_to_start').eq('enabled', true).limit(10)
    if (error) return 0
    const payload = approvalActivityStartPayload(approval, now)
    let started = 0
    for (const { token } of (data ?? []) as Array<{ token: string }>) {
      const result = await send(token, payload, Date.parse(approval.expires_at))
      if (result.ok) started++
      else if (result.retireToken) await retire(db, userId, token)
    }
    return started
  } catch {
    return 0
  }
}

/** Ends the request's activity on every iPhone that reported its update token. Never throws. */
export async function endApprovalActivity(db: Db, send: LiveActivitySender, userId: string, approvalId: string, now: number): Promise<number> {
  try {
    const { data, error } = await db.from('live_activity_tokens').select('token')
      .eq('user_id', userId).eq('kind', 'activity').eq('event_id', approvalActivityId(approvalId)).eq('enabled', true).limit(10)
    if (error) return 0
    const payload = approvalActivityEndPayload(now)
    let ended = 0
    for (const { token } of (data ?? []) as Array<{ token: string }>) {
      const result = await send(token, payload)
      if (result.ok) ended++
      // An ended activity's token is spent either way.
      if (result.ok || result.retireToken) await retire(db, userId, token)
    }
    return ended
  } catch {
    return 0
  }
}
