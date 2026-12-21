'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { APPROVAL_POLL_MS, approvalToShow, loadWaitingApprovals, sendApprovalAnswer, type ApprovalDecision, type WaitingApproval } from '@/lib/approvals/approvalClient'

/**
 * DEV-039: an agent's request shows on the computer the owner is using.
 *
 * Any open ScholarCal window (the website or the desktop app) asks the same
 * question the phone does, with the same two answers. It stays until it is
 * answered here or anywhere else; "Not now" only sets it aside in this window.
 */
export function ApprovalPrompt({ enabled }: { enabled: boolean }) {
  const [waiting, setWaiting] = useState<WaitingApproval[]>([])
  const [setAside, setSetAside] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<ApprovalDecision | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loading = useRef(false)

  const refresh = useCallback(async () => {
    if (loading.current || document.visibilityState === 'hidden') return
    loading.current = true
    try {
      const next = await loadWaitingApprovals(fetch)
      if (next) setWaiting(next)
    } finally { loading.current = false }
  }, [])

  useEffect(() => {
    if (!enabled) { setWaiting([]); return }
    void refresh()
    const timer = window.setInterval(() => void refresh(), APPROVAL_POLL_MS)
    // Coming back to the window is when the owner is most likely answering.
    const onReturn = () => { setSetAside(new Set()); void refresh() }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled, refresh])

  const answer = useCallback(async (id: string, decision: ApprovalDecision) => {
    setBusy(decision)
    setError(null)
    const outcome = await sendApprovalAnswer(fetch, id, decision)
    if (outcome === 'failed') setError('Could not send your answer. Check your connection and try again.')
    else setWaiting(list => list.filter(item => item.id !== id))
    setBusy(null)
  }, [])

  const current = enabled ? approvalToShow(waiting, setAside) : undefined
  if (!current) return null
  const more = waiting.filter(item => !setAside.has(item.id)).length - 1
  return (
    <AlertDialog open>
      {/* One column that cannot grow past the dialog, so a long unbroken command never pushes the buttons off screen. */}
      <AlertDialogContent data-testid="approval-prompt" className="grid-cols-[minmax(0,1fr)] [overflow-wrap:anywhere]">
        <AlertDialogHeader>
          <p className="text-sm font-semibold text-muted-foreground">{current.requested_by.name} asks to go ahead</p>
          <AlertDialogTitle>{current.action}</AlertDialogTitle>
          {current.detail ? (
            <pre className="max-h-[34vh] overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 text-left font-sans text-sm">{current.detail}</pre>
          ) : null}
          <AlertDialogDescription>Your answer covers only this. Anything else, your agent has to ask again.</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {/* The cancel button is what the dialog moves keyboard focus to when it opens. */}
          <AlertDialogCancel asChild>
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setSetAside(set => new Set(set).add(current.id))}>Not now</Button>
          </AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={busy !== null} onClick={() => void answer(current.id, 'decline')}>{busy === 'decline' ? 'Declining…' : 'Decline'}</Button>
          <Button type="button" disabled={busy !== null} onClick={() => void answer(current.id, 'approve')}>{busy === 'approve' ? 'Approving…' : 'Approve'}</Button>
        </div>
        {more > 0 ? <p className="text-xs text-muted-foreground">{more} more waiting after this one.</p> : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}
