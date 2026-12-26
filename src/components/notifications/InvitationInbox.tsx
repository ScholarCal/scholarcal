'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PendingRequest } from '../../../lib/requests/pendingRequests'
import { browserNotificationRequest, InvitationActions, invitationTime, type NotificationRequest } from '../../../lib/requests/invitationActions'
import { pendingRequestsFeed } from '../../../lib/notifications/notificationFeeds'
import './invitationInbox.css'
import { RequestDecisionButtons } from './InvitationButtons'

/** The same authoritative invitation cards appear in web and native assistants. */
export function InvitationInbox({ request = browserNotificationRequest, identity, onCount, targetId, onOpenEvent }: {
  request?: NotificationRequest
  /** Signed-in user id; native callers MUST pass it so an account switch never shows the previous account's invitations. */
  identity?: string | null
  onCount?: (count: number) => void
  targetId?: string
  onOpenEvent?: (id: string) => void
}) {
  const [items, setItems] = useState<PendingRequest[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [receipt, setReceipt] = useState('')
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [countering, setCountering] = useState<string | null>(null)
  const [start, setStart] = useState('')
  const actions = useMemo(() => new InvitationActions(request), [request])
  const feed = useMemo(() => pendingRequestsFeed(request, identity), [request, identity])
  const onCountRef = useRef(onCount)
  onCountRef.current = onCount
  // Shared per-transport feed (PERF-008): one timer per tab, paused while
  // hidden, and listeners fire only when the invitation list changes.
  useEffect(() => {
    // A new feed means a new transport or account: never keep the old cards.
    setItems([]); setSelected({}); setReceipt(''); setCountering(null)
    return feed.subscribe(({ data, error: feedError }) => {
      if (data) { setItems(data); onCountRef.current?.(data.length) }
      setError(feedError ?? '')
    })
  }, [feed])
  const refresh = useCallback(() => feed.refresh(), [feed])
  useEffect(() => {
    if (targetId && items.length) document.getElementById(`assistant-invitation-${targetId}`)?.scrollIntoView({ block: 'nearest' })
  }, [targetId, items])

  const respond = async (item: PendingRequest, decision: 'accept' | 'decline' | 'counter') => {
    if (busy) return
    setBusy(item.id); setError(''); setReceipt('')
    try {
      if (decision === 'counter') await actions.counter(item, start)
      else await actions.respond(item, decision, selected[item.id])
      setItems(current => current.filter(row => row.id !== item.id))
      setReceipt(decision === 'counter' ? `Sent your proposed time for “${item.title}”.` : `“${item.title}” ${decision === 'accept' ? 'accepted' : 'declined'}.`)
      setCountering(null); setStart('')
      await refresh()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Your response was not saved.') }
    finally { setBusy(null) }
  }
  if (!items.length && !error && !receipt) return null
  return <section className="invitation-inbox" aria-label="Assistant invitations">
    {items.length > 0 && <p className="invitation-intro">Your assistant has {items.length === 1 ? 'an invitation' : `${items.length} invitations`} for you</p>}
    {error && <div role="alert" className="invitation-error">{error} <button type="button" onClick={() => void refresh()}>Retry</button></div>}
    {receipt && <p role="status">{receipt}</p>}
    {items.map(item => <article key={`${item.kind}-${item.id}`} id={`assistant-invitation-${item.id}`} className="invitation-card">
      <p><strong>{item.from}</strong> invited you to <strong>{item.title}</strong>.</p>
      <p className="invitation-time">{invitationTime(item, selected[item.id])}</p>
      {(item.proposedTimes?.length ?? 0) > 1 && <label>Choose a time<select aria-label={`Time for ${item.title}`} value={selected[item.id] ?? item.proposedTimes![0].id} onChange={event => setSelected(current => ({ ...current, [item.id]: event.target.value }))}>{item.proposedTimes!.map(slot => <option key={slot.id} value={slot.id}>{invitationTime({ ...item, proposedTimes: [slot] })}</option>)}</select></label>}
      <p>Would you like to accept or decline?</p>
      <div className="invitation-actions">
        <RequestDecisionButtons item={item} busy={!!busy} saving={busy === item.id} onOpenEvent={onOpenEvent}
          onDecision={decision => void respond(item, decision)} onCounter={() => { setCountering(item.id); setStart('') }} />
        {'negotiationId' in item.acceptRef && <button type="button" disabled={!!busy} onClick={() => { setCountering(item.id); setStart('') }}>Propose a time</button>}
      </div>
      {countering === item.id && <form onSubmit={event => { event.preventDefault(); void respond(item, 'counter') }}><label>New start time<input type="datetime-local" required value={start} onChange={event => setStart(event.target.value)} /></label><div className="invitation-actions"><button type="submit" disabled={!!busy}>Send proposed time</button><button type="button" onClick={() => setCountering(null)}>Cancel</button></div></form>}
    </article>)}
  </section>
}
