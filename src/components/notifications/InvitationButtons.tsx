'use client'

import React, { useState } from 'react'
import type { PendingRequest } from '../../../lib/requests/pendingRequests'
import { browserNotificationRequest, invitationTime, type NotificationRequest } from '../../../lib/requests/invitationActions'
import { answerNotification, loadAssignedEvent, notificationInvitation, type Invitation } from '../../../lib/requests/notificationInvitation'

/** The bell and the phone's invitation list share the same decision controls. */
export function RequestDecisionButtons({ item, busy, saving, onDecision, onCounter, onOpenEvent }: {
  item: PendingRequest
  busy: boolean
  saving?: boolean
  onDecision: (decision: 'accept' | 'decline') => void
  onCounter: () => void
  onOpenEvent?: (id: string) => void
}) {
  const button = 'h-7 flex-1 rounded-md border px-2 text-xs font-medium disabled:opacity-50'
  return <>
    <button type="button" className={button + ' bg-primary text-primary-foreground'}
      disabled={busy || (item.kind === 'meeting' && !item.proposedTimes?.length)}
      onClick={() => onDecision('accept')}>{saving ? 'Saving…' : 'Accept'}</button>
    <button type="button" className={button} disabled={busy} onClick={() => onDecision('decline')}>Decline</button>
    {item.kind === 'meeting' && <button type="button" className={button} disabled={busy} onClick={onCounter}>Reschedule</button>}
    <EventReschedule item={item} onOpen={onOpenEvent} disabled={busy} />
  </>
}

/** Calendar event invitations have a recipient preview, not an editable sender event. */
function EventReschedule({ item, onOpen, disabled }: {
  item: PendingRequest
  onOpen?: (id: string) => void
  disabled: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  if (item.kind !== 'event_invite' || !('invitationId' in item.acceptRef)) return null
  const { invitationId } = item.acceptRef
  const details = item.eventDetails
  return <>
    <button type="button" className="rounded-md border px-2 text-xs" disabled={disabled}
      aria-expanded={onOpen ? undefined : expanded}
      onClick={() => onOpen ? onOpen(invitationId) : setExpanded(!expanded)}>Reschedule</button>
    {expanded && <section className="w-full space-y-1 rounded-md border p-2 text-xs" aria-label="Invited event">
      <strong>{item.title}</strong>
      <p>{invitationTime(item)}</p>
      {details?.location && <p>{details.location}</p>}
      {details?.description && <p>{details.description}</p>}
      {details?.message && <p>{details.message}</p>}
      <p>Contact {item.from} to suggest a different time.</p>
    </section>}
  </>
}

/** These notices don't have a corresponding /api/requests card. */
export function InvitationNoticeButtons({ payload, request = browserNotificationRequest, onAnswered, onOpen }: {
  payload?: Record<string, unknown> | null
  request?: NotificationRequest
  onAnswered: () => void
  onOpen?: (invitation: Invitation) => void
}) {
  const [busy, setBusy] = useState(false)
  const [answered, setAnswered] = useState(false)
  const [error, setError] = useState('')
  const [event, setEvent] = useState<Awaited<ReturnType<typeof loadAssignedEvent>>>()
  const invitation = notificationInvitation(payload)
  if (!invitation || invitation.kind === 'event') return null
  if (answered) return <p role="status">Response saved.</p>
  const reschedule = async () => {
    if (invitation.kind !== 'assignment') return
    if (onOpen) return onOpen(invitation)
    if (event) return setEvent(undefined)
    setError('')
    setBusy(true)
    try {
      setEvent(await loadAssignedEvent(request, invitation.eventId))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to open this event.')
    } finally { setBusy(false) }
  }
  const respond = async (decision: 'accept' | 'decline') => {
    setBusy(true)
    setError('')
    try {
      await answerNotification(request, invitation, decision)
      setAnswered(true)
      onAnswered()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your response was not saved.')
      setBusy(false)
    }
  }
  return <div className="invitation-actions mt-2 flex flex-wrap gap-2 text-xs">
    <button type="button" className="button compact primary rounded-md border p-2" disabled={busy} onClick={() => void respond('accept')}>Accept</button>
    <button type="button" className="button compact secondary rounded-md border p-2" disabled={busy} onClick={() => void respond('decline')}>Decline</button>
    {invitation.kind === 'assignment' && <button type="button" className="button compact secondary rounded-md border p-2" disabled={busy}
      aria-expanded={onOpen ? undefined : !!event} onClick={() => void reschedule()}>Reschedule</button>}
    {event && <section aria-label="Assigned event" className="w-full space-y-1 rounded-md border p-2">
      <strong>{event.title}</strong>
      <p>{event.all_day ? new Date(event.start_time).toLocaleDateString()
        : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
          .formatRange(new Date(event.start_time), new Date(event.end_time))}</p>
      <p>Contact the organizer to suggest a different time.</p>
    </section>}
    {error && <p role="alert">{error}</p>}
  </div>
}
