import { useCallback, useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { ModalSheet } from './ModalSheet'
import { apiJson } from '../lib/api'
import { endApprovalActivity } from '../lib/liveCountdown'
import { APPROVAL_TAP_EVENT, answerApproval, approvalToShow, loadPendingApprovals, takeApprovalTaps, type ApprovalDecision, type PendingApproval } from '../lib/approvals'

const platform = (): 'ios' | 'android' | 'web' => {
  const name = Capacitor.getPlatform()
  return name === 'ios' || name === 'android' ? name : 'web'
}

/**
 * DEV-036/037: an agent asks before a step that needs the owner's yes.
 *
 * The notification's Approve and Decline buttons land here and the answer is
 * sent at once. The question also stays in the app until it is answered: after
 * a tap on the notification itself, or after the notification was swiped
 * away, this sheet shows it the next time the app is opened.
 */
export function ApprovalPrompt() {
  const [waiting, setWaiting] = useState<PendingApproval[]>([])
  const [later, setLater] = useState<Set<string>>(new Set())
  const [tapped, setTapped] = useState<string | null>(null)
  const [busy, setBusy] = useState<ApprovalDecision | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loading = useRef(false)

  const refresh = useCallback(async () => {
    if (loading.current) return
    loading.current = true
    try { setWaiting(await loadPendingApprovals(apiJson)) } catch { /* Shown again on the next refresh. */ } finally { loading.current = false }
  }, [])

  const answer = useCallback(async (id: string, decision: ApprovalDecision) => {
    setBusy(decision)
    setError(null)
    try {
      await answerApproval(apiJson, id, decision, platform())
      void endApprovalActivity(id)
      setWaiting(list => list.filter(item => item.id !== id))
      setNotice(decision === 'approve' ? 'Approved. Your agent can go ahead.' : 'Declined. Your agent will not do it.')
      window.setTimeout(() => setNotice(null), 3500)
    } catch (failure) {
      // Already answered elsewhere, or expired: nothing is left to decide.
      const status = (failure as { status?: number })?.status
      if (status === 409 || status === 410 || status === 404) { void endApprovalActivity(id); setWaiting(list => list.filter(item => item.id !== id)) }
      else {
        setError('Could not send your answer. Check your connection and try again.')
        setLater(new Set())
        void refresh()
      }
    } finally { setBusy(null) }
  }, [refresh])

  useEffect(() => {
    void refresh()
    const onChange = () => { setLater(new Set()); void refresh() }
    const onTap = () => {
      const taps = takeApprovalTaps()
      for (const tap of taps) if (tap.decision) void answer(tap.id, tap.decision)
      const opened = taps.filter(tap => !tap.decision).pop()
      // Show the request whose notification was tapped, not the oldest one.
      if (opened) { setTapped(opened.id); onChange() }
    }
    // A button tapped while the app was closed is already waiting.
    onTap()
    window.addEventListener('scholarcal:notifications-changed', onChange)
    window.addEventListener(APPROVAL_TAP_EVENT, onTap)
    return () => {
      window.removeEventListener('scholarcal:notifications-changed', onChange)
      window.removeEventListener(APPROVAL_TAP_EVENT, onTap)
    }
  }, [answer, refresh])

  const current = approvalToShow(waiting, later, tapped)
  if (!current) return notice ? <div className="approval-notice" role="status">{notice}</div> : null
  const more = waiting.filter(item => !later.has(item.id)).length - 1
  return <ModalSheet onClose={() => setLater(set => new Set(set).add(current.id))} labelledBy="approval-title">
    <p className="approval-from">{current.requested_by.name} asks to go ahead</p>
    <h2 id="approval-title" className="approval-action">{current.action}</h2>
    {/* DEV-043: the two answers come first and large, so they are in view the
        moment the sheet opens, before any long detail. */}
    <div className="sheet-actions approval-actions">
      <button type="button" className="button danger" disabled={busy !== null} onClick={() => void answer(current.id, 'decline')}>{busy === 'decline' ? 'Declining…' : 'Decline'}</button>
      <button type="button" className="button primary" disabled={busy !== null} onClick={() => void answer(current.id, 'approve')}>{busy === 'approve' ? 'Approving…' : 'Approve'}</button>
    </div>
    {error ? <p className="danger-text" role="alert">{error}</p> : null}
    {current.detail ? <pre className="approval-detail">{current.detail}</pre> : null}
    <p className="muted approval-scope">Your answer covers only this. Anything else, your agent has to ask again.</p>
    {more > 0 ? <p className="muted approval-more">{more} more waiting after this one.</p> : null}
  </ModalSheet>
}
