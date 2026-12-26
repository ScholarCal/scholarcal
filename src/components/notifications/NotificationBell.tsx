'use client'

import { ContractNotificationActions } from '../contracts/ContractNotificationActions'

import { useState, useEffect, useCallback, useRef } from 'react'
import { ClashCard } from '../chat/ClashCard'
import { ReminderContent } from './EventCountdown'
import { AssignedToMe } from './AssignedToMe'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { BellOff, Bell, ArrowLeftRight, AlertTriangle, Clock, Mail, Check, CalendarPlus, Users } from 'lucide-react'
import {
  countUnreadInAppNotifications,
  inAppNotificationHref,
  type InAppNotification,
} from '@/lib/notifications/inApp'
import { foregroundNotificationsMuted, getNotificationPreferences, setNotificationPreferences } from '@/lib/notifications/preferences'
import { NOTIFICATIONS_CHANGED } from '../../../lib/requests/invitationActions'
import { inAppNotificationsFeed, pendingRequestsFeed, suggestionCountFeed } from '../../../lib/notifications/notificationFeeds'
import type { PendingRequest } from '@/lib/requests/pendingRequests'
import { usePushNotifications } from '@/hooks/usePushNotifications'
import { toast } from '@/components/ui/use-toast'

type NotificationCounts = {
  negotiations: number
  suggestions: number
  actionEmails: number
  inApp: number
}

export function NotificationBell() {
  const [counts, setCounts] = useState<NotificationCounts>({ negotiations: 0, suggestions: 0, actionEmails: 0, inApp: 0 })
  const [inAppItems, setInAppItems] = useState<InAppNotification[]>([])
  const [requests, setRequests] = useState<PendingRequest[]>([])
  const [actingId, setActingId] = useState<string | null>(null)
  const [selectedCandidates, setSelectedCandidates] = useState<Record<string, string>>({})
  const [counteringId, setCounteringId] = useState<string | null>(null)
  const [counterStart, setCounterStart] = useState('')
  /** What was offered back, shown in place of the card once a counter is sent. */
  const [counterOffered, setCounterOffered] = useState<{ id: string; starts: string[] } | null>(null)
  const [counterError, setCounterError] = useState<{ id: string; message: string } | null>(null)
  const [muted, setMuted] = useState(false)
  const [loadError, setLoadError] = useState('')
  const toggleMute = () => {
    const prefs = getNotificationPreferences()
    const next = !foregroundNotificationsMuted(prefs)
    setNotificationPreferences({ ...prefs, mutedUntil: next ? Date.now() + 60 * 60_000 : 0 })
    setMuted(next)
  }
  const [open, setOpen] = useState(false)
  const { supported, permission, subscribed, loading: pushLoading, enable: enablePush } = usePushNotifications()

  // Latest shared-feed snapshots; the bell derives its view from them and
  // never runs its own network timer (PERF-008).
  const snapshotRef = useRef<{
    inApp?: InAppNotification[]
    requests?: PendingRequest[]
    suggestions?: number
    inAppError: string | null
    requestsError: string | null
  }>({ inAppError: null, requestsError: null })

  const applySnapshot = useCallback(() => {
    const snapshot = snapshotRef.current
    setLoadError(snapshot.inAppError || snapshot.requestsError ? 'Could not refresh notifications. Your last loaded items are shown.' : '')
    if (!snapshot.inApp || !snapshot.requests) return

    const pendingRequests = snapshot.requests
    const actionableNegotiationIds = new Set(pendingRequests.flatMap((request) => (
      'negotiationId' in request.acceptRef ? [request.acceptRef.negotiationId] : []
    )))
    const inAppNotifications = snapshot.inApp.filter((notification: InAppNotification) => {
      const negotiationId = notification.payload?.negotiation_id
      return typeof negotiationId !== 'string' || !actionableNegotiationIds.has(negotiationId)
    })
    setInAppItems(inAppNotifications)
    setRequests(pendingRequests)

    setCounts({
      negotiations: pendingRequests.length,
      suggestions: snapshot.suggestions ?? 0,
      actionEmails: 0,
      inApp: countUnreadInAppNotifications(inAppNotifications),
    })
  }, [])

  /** Force a refresh (Retry button). */
  const loadCounts = useCallback(() => {
    void inAppNotificationsFeed().refresh()
    void pendingRequestsFeed().refresh()
    void suggestionCountFeed().refresh()
  }, [])

  /** Opening the bell refreshes anything older than the shared refresh gap. */
  const refreshIfStale = useCallback(() => {
    inAppNotificationsFeed().refreshIfStale()
    pendingRequestsFeed().refreshIfStale()
    suggestionCountFeed().refreshIfStale()
  }, [])

  useEffect(() => {
    const unsubscribers = [
      inAppNotificationsFeed().subscribe(({ data, error }) => {
        snapshotRef.current.inApp = data
        snapshotRef.current.inAppError = error
        applySnapshot()
      }),
      pendingRequestsFeed().subscribe(({ data, error }) => {
        snapshotRef.current.requests = data
        snapshotRef.current.requestsError = error
        applySnapshot()
      }),
      suggestionCountFeed().subscribe(({ data }) => {
        snapshotRef.current.suggestions = data
        applySnapshot()
      }),
    ]
    const updateMute = () => setMuted(foregroundNotificationsMuted())
    const show = () => { setOpen(true); refreshIfStale() }
    updateMute()
    if (new URLSearchParams(window.location.search).get('notifications') === '1') setOpen(true)
    // Local-only: the mute window can expire without any event.
    const interval = setInterval(updateMute, 15_000)
    window.addEventListener('scholarcal:open-notifications', show)
    window.addEventListener('scholarcal:notification-preferences', updateMute)
    window.addEventListener('storage', updateMute)
    return () => { unsubscribers.forEach((off) => off()); clearInterval(interval); window.removeEventListener('scholarcal:open-notifications', show); window.removeEventListener('scholarcal:notification-preferences', updateMute); window.removeEventListener('storage', updateMute) }
  }, [applySnapshot, refreshIfStale])

  const completeRequest = useCallback((req: PendingRequest) => {
    setRequests(prev => prev.filter(r => r.id !== req.id))
    setCounts(prev => ({ ...prev, negotiations: Math.max(0, prev.negotiations - 1) }))
    setCounteringId(null)
    setCounterStart('')
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
    window.dispatchEvent(new Event('eventsUpdated'))
  }, [])

  const respondToRequest = useCallback(async (req: PendingRequest, decision: 'accept' | 'decline') => {
    setActingId(req.id)
    try {
      let response: Response
      if (req.kind === 'meeting' && 'negotiationId' in req.acceptRef) {
        const candidateId = selectedCandidates[req.id] ?? req.acceptRef.candidateId
        if (decision === 'accept' && !candidateId) throw new Error('This proposal has no available time to accept.')
        response = await fetch(`/api/agent-bookings/negotiations/${req.acceptRef.negotiationId}/respond`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(decision === 'accept'
            ? { decision, candidateId }
            : { decision }),
        })
      } else if (req.kind === 'meeting' && 'messageId' in req.acceptRef) {
        response = await fetch('/api/agent/negotiate', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ messageId: req.acceptRef.messageId, decision }),
        })
      } else if ('calendarInvitationId' in req.acceptRef) {
        response = await fetch(`/api/shared-calendar-invitations/${req.acceptRef.calendarInvitationId}/respond`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }) })
      } else if (req.kind === 'calendar_invite' && 'calendarId' in req.acceptRef) {
        const path = decision === 'accept' ? 'accept' : 'decline'
        response = await fetch(`/api/calendars/${req.acceptRef.calendarId}/${path}`, {
          method: 'POST',
          credentials: 'include',
        })
      } else if (req.kind === 'event_invite' && 'invitationId' in req.acceptRef) {
        response = await fetch(`/api/calendar-invitations/${req.acceptRef.invitationId}/${decision}`, {
          method: 'POST',
          credentials: 'include',
        })
      } else {
        throw new Error('This request can no longer be handled.')
      }
      const body = await response.json().catch(() => ({}))
      if (!response.ok || body.success === false) {
        throw new Error(body.error ?? body.message ?? 'The response could not be saved.')
      }
      completeRequest(req)
      toast({
        title: decision === 'accept' ? 'Invitation accepted' : 'Invitation declined',
        description: decision === 'accept'
          ? 'Your response has been saved.'
          : 'The other person will see that you declined.',
      })
    } catch (error) {
      toast({
        title: 'Could not respond',
        description: error instanceof Error ? error.message : 'Try again.',
        variant: 'destructive',
      })
    } finally {
      setActingId(null)
    }
  }, [completeRequest, selectedCandidates])

  const proposeTime = useCallback(async (req: PendingRequest) => {
    if (!('negotiationId' in req.acceptRef)) return
    if (!counterStart) {
      toast({ title: 'Choose a proposed start time', variant: 'destructive' })
      return
    }
    const start = new Date(counterStart)
    if (Number.isNaN(start.getTime())) return
    const end = new Date(start.getTime() + (req.durationMinutes ?? 30) * 60_000)
    setActingId(req.id)
    try {
      const response = await fetch(`/api/agent-bookings/negotiations/${req.acceptRef.negotiationId}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          decision: 'counter',
          start: start.toISOString(),
          end: end.toISOString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'The proposed time could not be sent.')
      completeRequest(req)
      toast({ title: 'New time proposed', description: 'The other person can now review your time.' })
    } catch (error) {
      toast({
        title: 'Could not propose that time',
        description: error instanceof Error ? error.message : 'Try again.',
        variant: 'destructive',
      })
    } finally {
      setActingId(null)
    }
  }, [completeRequest, counterStart])

  /**
   * Answers a proposal with times this user is actually free, so a meeting
   * that is merely inconvenient no longer has to be declined and rebuilt.
   * The server picks the slots — finding them by hand was already possible.
   */
  const proposeAnotherTime = useCallback(async (req: PendingRequest) => {
    if (req.kind !== 'meeting' || !('negotiationId' in req.acceptRef)) return
    setActingId(req.id)
    setCounterError(null)
    try {
      const response = await fetch(
        `/api/agent-bookings/negotiations/${req.acceptRef.negotiationId}/counter-suggest`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: '{}',
        },
      )
      const body = await response.json().catch(() => null) as { slots?: Array<{ start_time: string; end_time: string; timezone: string }>; error?: string } | null

      if (!response.ok) {
        // A refusal here is actionable ("no free times"), so it is shown
        // rather than silently leaving the card looking unresponsive.
        setCounterError({ id: req.id, message: body?.error ?? 'Could not propose another time.' })
        return
      }

      const chosen = body?.slots?.[0]
      if (!chosen) {
        setCounterError({ id: req.id, message: 'No free time was returned. Try again.' })
        return
      }
      const sent = await fetch(`/api/agent-bookings/negotiations/${req.acceptRef.negotiationId}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ decision: 'counter', start: chosen.start_time, end: chosen.end_time, timezone: chosen.timezone }),
      })
      const sentBody = await sent.json().catch(() => null) as { error?: string } | null
      if (!sent.ok) {
        setCounterError({ id: req.id, message: sentBody?.error ?? 'Could not send the proposed time.' })
        return
      }
      setCounterOffered({ id: req.id, starts: [chosen.start_time] })
      setRequests(prev => prev.filter(r => r.id !== req.id))
      setCounts(prev => ({ ...prev, negotiations: Math.max(0, prev.negotiations - 1) }))
    } catch {
      setCounterError({ id: req.id, message: 'Could not reach ScholarCal. Try again.' })
    } finally {
      setActingId(null)
    }
  }, [])

  const markAsRead = useCallback(async (id: string) => {
    try {
      const response = await fetch('/api/notifications/in-app', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ id, status: 'read' }),
      })
      if (!response.ok) return

      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
      setInAppItems(prev => prev.filter(n => n.id !== id))
      setCounts(prev => ({ ...prev, inApp: Math.max(0, prev.inApp - 1) }))
    } catch {
      // silent
    }
  }, [])

  const total = counts.negotiations + counts.suggestions + counts.actionEmails + counts.inApp

  return (
    <Popover open={open} onOpenChange={value => { setOpen(value); if (value) refreshIfStale() }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="relative shrink-0" aria-label={`Notifications${total ? `, ${total} unread` : ''}${muted ? ', muted on this browser' : ''}`} title="Notifications · right-click to mute banners and sounds for one hour" onContextMenu={event => { event.preventDefault(); toggleMute() }}>
          {muted ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          {total > 0 && (
            <span className="absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full bg-red-500 text-white text-[10px] flex items-center justify-center">
              {total > 9 ? '9+' : total}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-1rem)] max-h-[min(75dvh,640px)] overflow-y-auto overscroll-contain p-3" align="end">
        <div className="flex items-center justify-between gap-2 mb-2"><p className="text-sm font-medium">Notifications</p><Button variant="ghost" size="sm" onClick={toggleMute}>{muted ? 'Unmute' : 'Mute for 1 hour'}</Button></div>
        <AssignedToMe />
        <p className="mb-3 text-xs text-muted-foreground">{muted ? 'Banners and sounds are muted on this browser. Invitations and phone push stay available.' : 'Mute controls banners and sounds on this browser.'}</p>
        {loadError && <p role="alert" className="mb-3 text-xs text-red-600">{loadError} <button type="button" onClick={loadCounts}>Retry</button></p>}
        {supported && !subscribed && (
          <div className="mb-3 rounded-md border border-border bg-muted/40 p-2.5">
            <p className="text-sm font-medium">Enable push reminders</p>
            <p className="mt-1 text-xs text-muted-foreground">
              ScholarCal can send browser alerts for upcoming reminders on this device.
            </p>
            <Button
              size="sm"
              className="mt-2 h-8"
              onClick={() => { void enablePush() }}
              disabled={pushLoading || permission === 'denied'}
            >
              {pushLoading ? 'Enabling…' : permission === 'denied' ? 'Browser blocked notifications' : 'Enable push alerts'}
            </Button>
          </div>
        )}
        {supported && subscribed && (
          <div className="mb-3 rounded-md border border-emerald-500/20 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
            Push reminders are active on this device.
          </div>
        )}
        {counterOffered && (
          <div className="mb-3 rounded-md border border-border bg-muted/40 p-2.5">
            <p className="text-xs font-medium">Times sent back</p>
            <ul className="mt-1 space-y-0.5">
              {counterOffered.starts.map((start) => (
                <li key={start} className="text-[11px] text-muted-foreground">
                  {new Date(start).toLocaleString(undefined, {
                    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                  })}
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Their agent will reply when one is picked.
            </p>
          </div>
        )}
        {total === 0 && !counterOffered ? (
          <p className="text-sm text-muted-foreground">All caught up!</p>
        ) : (
          <div className="space-y-2">
            {requests.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Requests</p>
                {requests.map((req) => (
                  <div key={`${req.kind}-${req.id}`} className="rounded-md border border-border p-2.5">
                    <div className="flex items-start gap-2">
                      {req.kind === 'meeting' ? (
                        <ArrowLeftRight className="h-4 w-4 text-purple-500 mt-0.5 shrink-0" />
                      ) : req.kind === 'event_invite' ? (
                        <CalendarPlus className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                      ) : (
                        <CalendarPlus className="h-4 w-4 text-emerald-500 mt-0.5 shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{req.title}</p>
                        <p className="text-xs text-muted-foreground line-clamp-2">
                          <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" />{req.from}</span>
                          {' · '}{req.subtitle}
                        </p>
                      </div>
                    </div>
                    {req.kind === 'meeting' && req.proposedTimes && req.proposedTimes.length > 1 && (
                      <select
                        className="mt-2 h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                        value={selectedCandidates[req.id] ?? req.proposedTimes[0].id}
                        onChange={(event) => setSelectedCandidates((current) => ({
                          ...current,
                          [req.id]: event.target.value,
                        }))}
                        aria-label={`Choose a time for ${req.title}`}
                      >
                        {req.proposedTimes.map((slot) => (
                          <option key={slot.id} value={slot.id}>
                            {new Date(slot.start).toLocaleString([], {
                              weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                            })}
                          </option>
                        ))}
                      </select>
                    )}
                    {counterError?.id === req.id && (
                      <p className="mt-2 text-[11px] text-destructive">{counterError.message}</p>
                    )}
                    <div className="mt-2 flex gap-2">
                      <Button
                        size="sm"
                        className="h-7 flex-1 text-xs"
                        disabled={actingId === req.id}
                        onClick={() => respondToRequest(req, 'accept')}
                      >
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 flex-1 text-xs"
                        disabled={actingId === req.id}
                        onClick={() => respondToRequest(req, 'decline')}
                      >
                        Decline
                      </Button>
                    </div>
                    {req.kind === 'meeting' && 'negotiationId' in req.acceptRef && (
                      counteringId === req.id ? (
                        <div className="mt-2 space-y-2 rounded-md bg-muted/50 p-2">
                          <label className="block text-xs font-medium" htmlFor={`counter-${req.id}`}>Propose a start time</label>
                          <input
                            id={`counter-${req.id}`}
                            type="datetime-local"
                            value={counterStart}
                            onChange={(event) => setCounterStart(event.target.value)}
                            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                          />
                          <div className="flex gap-2">
                            <Button size="sm" className="h-7 flex-1 text-xs" disabled={actingId === req.id} onClick={() => proposeTime(req)}>
                              Send time
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 flex-1 text-xs" onClick={() => { setCounteringId(null); setCounterStart('') }}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="mt-1 h-7 w-full text-xs"
                          disabled={actingId === req.id}
                          onClick={() => setCounteringId(req.id)}
                        >
                          Propose a different time
                        </Button>
                      ))}
                    {req.kind === 'meeting' && 'negotiationId' in req.acceptRef && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="mt-1 h-7 w-full text-xs"
                        disabled={actingId === req.id}
                        onClick={() => proposeAnotherTime(req)}
                      >
                        <Clock className="mr-1.5 h-3 w-3" />
                        {actingId === req.id ? 'Finding your free times…' : 'Propose another time'}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {counts.suggestions > 0 && (
              <div className="flex items-center gap-2 text-sm">
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                <span>{counts.suggestions} suggestion{counts.suggestions > 1 ? 's' : ''}</span>
              </div>
            )}
            {counts.actionEmails > 0 && (
              <div className="flex items-center gap-2 text-sm">
                <Mail className="h-4 w-4 text-blue-500 shrink-0" />
                <span>{counts.actionEmails} action email{counts.actionEmails > 1 ? 's' : ''}</span>
              </div>
            )}

            {inAppItems.length > 0 && (
              <>
                <hr className="my-1" />
                <div className="space-y-1.5">
                  {inAppItems.map((item) => (
                    <div key={item.id} className="flex items-start gap-2 rounded-md p-1.5 hover:bg-muted group">
                      <div className="flex-1 min-w-0">
                        {item.payload?.kind === 'paired_clash' && !item.payload.restoreId && !item.payload.confirmed && item.status === 'sent'
                          ? <ClashCard description={item.body} onConfirm={() => void markAsRead(item.id)}
                              onReschedule={() => window.location.assign(inAppNotificationHref(item.payload))} />
                          : <a className="grid gap-1 rounded-2xl text-sm" href={inAppNotificationHref(item.payload)}><ReminderContent item={item} /></a>}
                        <ContractNotificationActions payload={item.payload} onOpen={() => setOpen(false)} />
                      </div>
                      <button
                        onClick={() => markAsRead(item.id)}
                        className="opacity-70 hover:opacity-100 focus:opacity-100 transition-opacity p-1"
                        title="Mark as read"
                        aria-label={`Mark ${item.title} as read`}
                      >
                        <Check className="h-3.5 w-3.5 text-muted-foreground" />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
