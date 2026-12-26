import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  Mail,
  MessageSquare,
  Link2,
  Plus,
  RefreshCw,
  Send,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import type {
  AgentNotification,
  CalendarEvent,
  CalendarInvitationView,
  ContactConnectionView,
  ContactRequestView,
  DeepLinkTarget,
} from '../types'
import { apiJson, postJson } from '../lib/api'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { ModalSheet } from '../components/ModalSheet'
import { OfflineBanner } from '../components/OfflineBanner'
import { ProposalCard } from '../components/ProposalCard'
import { PairingSheet } from '../components/PairingSheet'
import { acceptPairingCode } from '../lib/pairingLink'

type Section = 'agent' | 'requests' | 'invitations' | 'connections'

type InvitationDraft = {
  connection: ContactConnectionView
  eventId: string
  kind: 'fixed' | 'flexible'
  message: string
  durationMinutes: number
  timeframeStart: string
  timeframeEnd: string
}

function isProposal(message: AgentNotification) {
  return message.type === 'meeting_proposal' || message.type === 'counter_proposal'
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime()
  const minutes = Math.max(0, Math.floor(diff / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function agentMessageIcon(type: AgentNotification['type']) {
  switch (type) {
    case 'meeting_proposal': return <CalendarPlus />
    case 'accept': return <Check />
    case 'decline':
    case 'cancel':
      return <X />
    case 'counter_proposal': return <RefreshCw />
    default: return <MessageSquare />
  }
}

function agentMessageAccent(type: AgentNotification['type']) {
  switch (type) {
    case 'meeting_proposal': return 'agent-accent-proposal'
    case 'accept': return 'agent-accent-accept'
    case 'decline':
    case 'cancel':
      return 'agent-accent-decline'
    case 'counter_proposal': return 'agent-accent-counter'
    default: return 'agent-accent-message'
  }
}

function localInputValue(iso: string) {
  const date = new Date(iso)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

function eventDurationMinutes(event: CalendarEvent) {
  return Math.max(15, Math.round(
    (new Date(event.end_time).getTime() - new Date(event.start_time).getTime()) / 60_000,
  ))
}

function entityElementId(id: string) {
  return `contacts-entity-${id}`
}

export function ContactsScreen({
  target,
  onBadgeChange,
}: {
  target?: DeepLinkTarget
  onBadgeChange?: (count: number) => void
}) {
  const targetId = target?.entityId
  const openedTarget = useRef<DeepLinkTarget | undefined>(undefined)
  const online = useOnlineStatus()
  const [agentMessages, setAgentMessages] = useState<AgentNotification[]>([])
  const [requests, setRequests] = useState<ContactRequestView[]>([])
  const [connections, setConnections] = useState<ContactConnectionView[]>([])
  const [invitations, setInvitations] = useState<CalendarInvitationView[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | undefined>(targetId)
  const [expanded, setExpanded] = useState<Record<Section, boolean>>({
    agent: true,
    requests: true,
    invitations: true,
    connections: true,
  })
  const [showAddContact, setShowAddContact] = useState(false)
  const [showPairing, setShowPairing] = useState(false)
  const pairHandled = useRef<string | null>(null)
  const [addEmail, setAddEmail] = useState('')
  const [addName, setAddName] = useState('')
  const [invitationDraft, setInvitationDraft] = useState<InvitationDraft | null>(null)
  const [invitableEvents, setInvitableEvents] = useState<CalendarEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [expandedAgentId, setExpandedAgentId] = useState<string | null>(null)

  const pendingRequests = useMemo(
    () => requests.filter((request) => request.status === 'pending'),
    [requests],
  )
  const incomingPendingRequests = useMemo(
    () => pendingRequests.filter((request) => request.direction === 'incoming'),
    [pendingRequests],
  )
  const pendingInvitations = useMemo(
    () => invitations.filter((invitation) => (
      invitation.status === 'pending' && invitation.direction === 'incoming'
    )),
    [invitations],
  )
  const unreadAgent = useMemo(
    () => agentMessages.filter((message) => message.status === 'pending').length,
    [agentMessages],
  )

  const toggle = (section: Section) => {
    setExpanded((previous) => ({ ...previous, [section]: !previous[section] }))
  }

  const load = useCallback(async (silent = false) => {
    if (!online) {
      setLoading(false)
      setRefreshing(false)
      return
    }
    if (silent) setRefreshing(true)
    try {
      const [agentResult, requestsResult, connectionsResult, invitationsResult] = await Promise.all([
        apiJson<{ notifications: AgentNotification[] }>('/api/agent/messages?status=all'),
        apiJson<{ requests: ContactRequestView[] }>('/api/contacts/requests?status=all'),
        apiJson<{ connections: ContactConnectionView[] }>('/api/contacts/connections'),
        apiJson<{ invitations: CalendarInvitationView[] }>('/api/calendar-invitations?direction=all&status=all'),
      ])
      setAgentMessages(agentResult.notifications)
      setRequests(requestsResult.requests)
      setConnections(connectionsResult.connections)
      setInvitations(invitationsResult.invitations)

      const badgeCount = agentResult.notifications.filter((message) => message.status === 'pending').length
        + requestsResult.requests.filter((request) => (
          request.status === 'pending' && request.direction === 'incoming'
        )).length
        + invitationsResult.invitations.filter((invitation) => (
          invitation.status === 'pending' && invitation.direction === 'incoming'
        )).length
      onBadgeChange?.(badgeCount)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load contacts data.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [online, onBadgeChange])

  useEffect(() => {
    // A push can arrive while Contacts is already open with an older feed.
    void load()
  }, [load, target])

  useEffect(() => {
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') void load(true)
    }
    window.addEventListener('focus', refreshOnFocus)
    document.addEventListener('visibilitychange', refreshOnFocus)
    return () => {
      window.removeEventListener('focus', refreshOnFocus)
      document.removeEventListener('visibilitychange', refreshOnFocus)
    }
  }, [load])

  // Handle incoming pair deep links (targetId = "pair:CODE")
  useEffect(() => {
    if (!targetId?.startsWith('pair:')) return
    const code = targetId.slice(5)
    if (!code || pairHandled.current === code) return
    pairHandled.current = code
    void (async () => {
      const result = await acceptPairingCode(code)
      if (result.success) {
        setStatus(result.message)
        void load(true)
      } else {
        setError(result.message)
      }
    })()
  }, [targetId, load])

  useEffect(() => {
    if (!targetId || loading || targetId.startsWith('pair:')) return
    setFocusedId(targetId)
    let section: Section | null = null
    const match = agentMessages.find(message => message.id === targetId)
    if (match) {
      section = 'agent'
      if (isProposal(match) && openedTarget.current !== target) {
        openedTarget.current = target
        setExpandedAgentId(targetId)
      }
    }
    else if (requests.some((request) => request.id === targetId)) section = 'requests'
    else if (invitations.some((invitation) => invitation.id === targetId)) section = 'invitations'
    else if (connections.some((connection) => connection.id === targetId)) section = 'connections'
    if (section) {
      setExpanded((previous) => ({ ...previous, [section as Section]: true }))
    }
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(entityElementId(targetId))?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [agentMessages, connections, invitations, loading, requests, targetId, target])

  const clearFeedback = () => {
    setError(null)
    setStatus(null)
  }

  const runAction = async (
    id: string,
    action: () => Promise<unknown>,
    successMessage: string,
    failureMessage: string,
  ): Promise<boolean> => {
    clearFeedback()
    setBusy(id)
    try {
      await action()
      setStatus(successMessage)
      await load()
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : failureMessage)
      return false
    } finally {
      setBusy(null)
    }
  }

  const addContact = async () => {
    const email = addEmail.trim().toLowerCase()
    if (!email) {
      setError('Enter an email address.')
      return
    }
    const saved = await runAction(
      'add-contact',
      () => postJson('/api/contacts', {
        name: addName.trim() || email.split('@')[0],
        email,
      }),
      'Contact added. If they use ScholarCal, your connection request is on its way.',
      'Failed to add contact.',
    )
    if (saved) {
      setAddEmail('')
      setAddName('')
      setShowAddContact(false)
    }
  }

  const markAgentRead = async (message: AgentNotification) => {
    if (message.status === 'pending') {
      try {
        await apiJson('/api/agent/messages', {
          method: 'PATCH',
          body: JSON.stringify({ id: message.id, status: 'processed' }),
        })
        setAgentMessages((previous) => previous.map((item) => (
          item.id === message.id ? { ...item, status: 'processed' as const } : item
        )))
        onBadgeChange?.(
          Math.max(0, unreadAgent - 1) + incomingPendingRequests.length + pendingInvitations.length,
        )
      } catch {
        // Reading a card remains useful even if acknowledgement must retry.
      }
    }
    const invitationId = message.payload.invitation_id
    if (typeof invitationId === 'string' && invitations.some((item) => item.id === invitationId)) {
      setExpanded((previous) => ({ ...previous, invitations: true }))
      setFocusedId(invitationId)
      window.requestAnimationFrame(() => {
        document.getElementById(entityElementId(invitationId))?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        })
      })
    } else {
      setFocusedId(message.id)
    }
  }

  const toggleAgentProposal = (message: AgentNotification) => {
    if (!isProposal(message)) return void markAgentRead(message)
    setExpandedAgentId(current => current === message.id ? null : message.id)
  }

  // Organizer-only: their own agent looks for a mutually free time and sends
  // it through the real negotiation, instead of leaving the conflict
  // unresolved. It only ever moves the organizer's own calendar.
  const coordinateInvitation = (invitation: CalendarInvitationView) => runAction(
    invitation.id,
    () => postJson(`/api/calendar-invitations/${invitation.id}/coordinate`, {}),
    'Looking for a time that works for both of you — this will update once they respond.',
    'Could not start coordinating a new time.',
  )

  const openInvitationComposer = async (connection: ContactConnectionView) => {
    clearFeedback()
    setEventsLoading(true)
    setInvitableEvents([])
    setInvitationDraft({
      connection,
      eventId: '',
      kind: 'fixed',
      message: '',
      durationMinutes: 60,
      timeframeStart: '',
      timeframeEnd: '',
    })
    try {
      const start = new Date()
      const end = new Date(start.getTime() + 365 * 86_400_000)
      const result = await apiJson<{ events: CalendarEvent[] }>(
        `/api/unified/events?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`,
      )
      const localEvents = result.events.filter((event) => (
        event.provider === 'local'
        && event.is_read_only !== true
        && new Date(event.end_time).getTime() >= Date.now()
      ))
      setInvitableEvents(localEvents)
      const first = localEvents[0]
      if (first) {
        setInvitationDraft((previous) => previous ? {
          ...previous,
          eventId: first.id,
          durationMinutes: eventDurationMinutes(first),
          timeframeStart: localInputValue(first.start_time),
          timeframeEnd: localInputValue(new Date(
            new Date(first.start_time).getTime() + 7 * 86_400_000,
          ).toISOString()),
        } : null)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load events to invite.')
    } finally {
      setEventsLoading(false)
    }
  }

  const chooseInvitationEvent = (eventId: string) => {
    const event = invitableEvents.find((candidate) => candidate.id === eventId)
    setInvitationDraft((previous) => {
      if (!previous) return previous
      if (!event) return { ...previous, eventId }
      return {
        ...previous,
        eventId,
        durationMinutes: eventDurationMinutes(event),
        timeframeStart: localInputValue(event.start_time),
        timeframeEnd: localInputValue(new Date(
          new Date(event.start_time).getTime() + 7 * 86_400_000,
        ).toISOString()),
      }
    })
  }

  const sendInvitation = async () => {
    if (!invitationDraft?.eventId) {
      setError('Choose an event to invite this connection to.')
      return
    }
    if (
      invitationDraft.kind === 'flexible'
      && (!invitationDraft.timeframeStart || !invitationDraft.timeframeEnd)
    ) {
      setError('Choose a start and end for the flexible timeframe.')
      return
    }

    const draft = invitationDraft
    const sent = await runAction(
      `invite-${draft.connection.id}`,
      () => postJson('/api/calendar-invitations', {
        sender_event_id: draft.eventId,
        connection_id: draft.connection.id,
        kind: draft.kind,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        message: draft.message.trim() || null,
        idempotency_key: `mobile-invite:${draft.connection.id}:${draft.eventId}:${Date.now()}`,
        ...(draft.kind === 'flexible' ? {
          duration_minutes: draft.durationMinutes,
          timeframe_start: new Date(draft.timeframeStart).toISOString(),
          timeframe_end: new Date(draft.timeframeEnd).toISOString(),
        } : {}),
      }),
      `Invitation sent to ${draft.connection.peer.name}.`,
      'Failed to send invitation.',
    )
    if (sent) setInvitationDraft(null)
  }

  if (loading) {
    return <div className="screen-content">
      <div className="empty-state">
        <LoaderCircle className="spin" />
        <p>Loading contacts…</p>
      </div>
    </div>
  }

  return <div className="screen-content contacts-screen">
    {!online && <OfflineBanner />}
    <header className="contacts-header">
      <div>
        <p className="eyebrow">SOCIAL SCHEDULING</p>
        <h1><Users /> People</h1>
      </div>
      <button
        className="icon-button"
        type="button"
        aria-label="Refresh contacts"
        disabled={!online || refreshing}
        onClick={() => void load(true)}
      >
        <RefreshCw className={refreshing ? 'spin' : ''} />
      </button>
    </header>

    <div aria-live="polite">
      {error && <div className="contacts-feedback error">{error}</div>}
      {status && <div className="contacts-feedback success">{status}</div>}
    </div>

    {target?.proposal?.bookingOnly && (
      <section className="contacts-section" id={entityElementId(target.proposal.id)}>
        <ProposalCard key={target.proposal.id} bookingId={target.proposal.id} tap={target.proposal} onSent={() => void load(true)} />
      </section>
    )}
    <section className="contacts-section">
      <button
        type="button"
        className="section-header"
        aria-expanded={expanded.agent}
        onClick={() => toggle('agent')}
      >
        <Bell />
        <span>Agent Messages{unreadAgent > 0 ? ` (${unreadAgent})` : ''}</span>
        {expanded.agent ? <ChevronUp /> : <ChevronDown />}
      </button>
      {expanded.agent && <div className="section-body">
        {agentMessages.length === 0
          ? <p className="empty-hint">Agent proposals and scheduling updates will appear here.</p>
          : agentMessages.map((message) => {
            return (
              <div id={entityElementId(message.id)} key={message.id} className="agent-message-card-wrapper">
                <button
                  type="button"
                  className={[
                    'agent-message-card',
                    agentMessageAccent(message.type),
                    message.status === 'pending' ? 'unread' : '',
                    focusedId === message.id ? 'targeted' : '',
                  ].join(' ')}
                  aria-expanded={isProposal(message) ? expandedAgentId === message.id : undefined}
                  onClick={() => toggleAgentProposal(message)}
                >
                  <span className="agent-message-icon">{agentMessageIcon(message.type)}</span>
                  <span className="agent-message-content">
                    <strong>{message.peer_name}</strong>
                    <span>{message.summary}</span>
                    <time>{timeAgo(message.created_at)}</time>
                  </span>
                </button>
                {expandedAgentId === message.id && (
                  <ProposalCard message={message} tap={target?.proposal} onSent={() => void load(true)} />
                )}
              </div>
            )
          })}
      </div>}
    </section>

    <section className="contacts-section">
      <button
        type="button"
        className="section-header"
        aria-expanded={expanded.requests}
        onClick={() => toggle('requests')}
      >
        <UserPlus />
        <span>Pending Requests{pendingRequests.length > 0 ? ` (${pendingRequests.length})` : ''}</span>
        {expanded.requests ? <ChevronUp /> : <ChevronDown />}
      </button>
      {expanded.requests && <div className="section-body">
        {pendingRequests.length === 0
          ? <p className="empty-hint">No pending connection requests.</p>
          : pendingRequests.map((request) => (
            <article
              id={entityElementId(request.id)}
              key={request.id}
              className={`request-row ${focusedId === request.id ? 'targeted' : ''}`}
            >
              <div className="request-info">
                <strong>{request.peer.name}</strong>
                <small>{request.peer.email}</small>
                <span className={`badge ${request.direction}`}>{request.direction}</span>
              </div>
              <div className="request-actions">
                {request.direction === 'incoming' ? <>
                  <button
                    type="button"
                    className="button compact primary"
                    disabled={busy === request.id}
                    onClick={() => void runAction(
                      request.id,
                      () => postJson(`/api/contacts/requests/${request.id}/accept`, {}),
                      'Contact request accepted.',
                      'Failed to accept request.',
                    )}
                  >
                    {busy === request.id ? <LoaderCircle className="spin" /> : <UserCheck />}
                    Accept
                  </button>
                  <button
                    type="button"
                    className="button compact"
                    disabled={busy === request.id}
                    onClick={() => void runAction(
                      request.id,
                      () => postJson(`/api/contacts/requests/${request.id}/decline`, {}),
                      'Contact request declined.',
                      'Failed to decline request.',
                    )}
                  >
                    <X /> Decline
                  </button>
                </> : <button
                  type="button"
                  className="button compact"
                  disabled={busy === request.id}
                  onClick={() => void runAction(
                    request.id,
                    () => apiJson(`/api/contacts/requests/${request.id}`, { method: 'DELETE' }),
                    'Contact request cancelled.',
                    'Failed to cancel request.',
                  )}
                >
                  Cancel
                </button>}
              </div>
            </article>
          ))}
      </div>}
    </section>

    <section className="contacts-section">
      <button
        type="button"
        className="section-header"
        aria-expanded={expanded.invitations}
        onClick={() => toggle('invitations')}
      >
        <Mail />
        <span>Calendar Invitations{pendingInvitations.length > 0 ? ` (${pendingInvitations.length})` : ''}</span>
        {expanded.invitations ? <ChevronUp /> : <ChevronDown />}
      </button>
      {expanded.invitations && <div className="section-body">
        {invitations.length === 0
          ? <p className="empty-hint">No calendar invitations yet.</p>
          : invitations.map((invitation) => {
            const eventDate = new Date(invitation.event.start_time)
            return <article
              id={entityElementId(invitation.id)}
              key={invitation.id}
              className={[
                'invitation-card',
                invitation.status,
                focusedId === invitation.id ? 'targeted' : '',
              ].join(' ')}
            >
              <div className="invitation-header">
                <span className={`badge ${invitation.direction}`}>{invitation.direction}</span>
                <span className={`badge kind-${invitation.kind}`}>{invitation.kind}</span>
                {invitation.status !== 'pending'
                  && <span className={`badge status-${invitation.status}`}>{invitation.status}</span>}
              </div>
              <div className="invitation-preview">
                <time className="invitation-date-chip" dateTime={invitation.event.start_time}>
                  <span>{eventDate.toLocaleDateString(undefined, { month: 'short' })}</span>
                  <strong>{eventDate.getDate()}</strong>
                </time>
                <div>
                  <div className="invitation-event">
                    {invitation.event.color
                      && <span className="event-dot" style={{ background: invitation.event.color }} />}
                    <strong>{invitation.event.title}</strong>
                  </div>
                  <div className="invitation-meta">
                    <small>{invitation.peer.name}</small>
                    <small>{eventDate.toLocaleTimeString(undefined, {
                      hour: 'numeric',
                      minute: '2-digit',
                    })}</small>
                    {invitation.event.location && <small>📍 {invitation.event.location}</small>}
                  </div>
                </div>
              </div>
              {invitation.message && <p className="invitation-message">“{invitation.message}”</p>}
              {invitation.status === 'pending' && invitation.direction === 'incoming'
                && <div className="invitation-actions">
                  <button
                    type="button"
                    className="button compact primary"
                    disabled={busy === invitation.id}
                    onClick={() => void runAction(
                      invitation.id,
                      () => postJson(`/api/calendar-invitations/${invitation.id}/accept`, {}),
                      'Invitation accepted.',
                      'Failed to accept invitation.',
                    )}
                  >
                    {busy === invitation.id ? <LoaderCircle className="spin" /> : <Check />}
                    Accept
                  </button>
                  <button
                    type="button"
                    className="button compact"
                    disabled={busy === invitation.id}
                    onClick={() => void runAction(
                      invitation.id,
                      () => postJson(`/api/calendar-invitations/${invitation.id}/decline`, {}),
                      'Invitation declined.',
                      'Failed to decline invitation.',
                    )}
                  >
                    <X /> Decline
                  </button>
                </div>}
              {invitation.negotiation && <div className="invitation-negotiation">
                <small>Negotiation: {invitation.negotiation.status} ({invitation.negotiation.reason})</small>
                {invitation.direction === 'outgoing' && invitation.negotiation.status === 'pending' ? (
                  <button
                    type="button"
                    className="button compact secondary"
                    disabled={busy === invitation.id}
                    onClick={() => void coordinateInvitation(invitation)}
                  >
                    {busy === invitation.id ? <LoaderCircle className="spin" /> : null} Coordinate a time
                  </button>
                ) : null}
              </div>}
            </article>
          })}
      </div>}
    </section>

    <section className="contacts-section">
      <button
        type="button"
        className="section-header"
        aria-expanded={expanded.connections}
        onClick={() => toggle('connections')}
      >
        <Users />
        <span>Connections ({connections.filter((connection) => connection.status === 'active').length})</span>
        {expanded.connections ? <ChevronUp /> : <ChevronDown />}
      </button>
      {expanded.connections && <div className="section-body">
        {connections.length === 0
          ? <p className="empty-hint">No connections yet. Add a contact to get started.</p>
          : connections.map((connection) => (
            <article
              id={entityElementId(connection.id)}
              key={connection.id}
              className={[
                'connection-row',
                connection.status,
                focusedId === connection.id ? 'targeted' : '',
              ].join(' ')}
            >
              <div className="connection-info">
                <strong>{connection.peer.name}</strong>
                <small>{connection.peer.email}</small>
                <span className={`badge agent-${connection.agent_pairing}`}>
                  Agent: {connection.agent_pairing}
                </span>
              </div>
              {connection.status === 'active' && <div className="connection-actions">
                <button
                  type="button"
                  className="button compact primary"
                  disabled={busy === connection.id}
                  onClick={() => void openInvitationComposer(connection)}
                >
                  <CalendarPlus /> Invite
                </button>
                <button
                  type="button"
                  className="button compact danger"
                  disabled={busy === connection.id}
                  onClick={() => {
                    if (!window.confirm(`Revoke your connection with ${connection.peer.name}? Their agent will no longer be able to schedule with you.`)) return
                    void runAction(
                      connection.id,
                      () => postJson(`/api/contacts/connections/${connection.id}/revoke`, {}),
                      'Connection revoked.',
                      'Failed to revoke connection.',
                    )
                  }}
                >
                  <UserMinus /> Revoke
                </button>
              </div>}
            </article>
          ))}
      </div>}
    </section>

    <div className="contacts-fab-row">
      <button
        type="button"
        className="add-contact-fab share-link"
        aria-label="Share your link"
        onClick={() => {
          clearFeedback()
          setShowPairing(true)
        }}
      >
        <Link2 />
      </button>
      <button
        type="button"
        className="add-contact-fab"
        aria-label="Add contact"
        onClick={() => {
          clearFeedback()
          setShowAddContact(true)
        }}
      >
        <Plus />
      </button>
    </div>

    {showPairing && <PairingSheet onClose={() => setShowPairing(false)} />}

    {showAddContact && <ModalSheet
      onClose={() => setShowAddContact(false)}
      backdropClassName="sheet-backdrop"
      sheetClassName="add-contact-sheet"
      labelledBy="add-contact-title"
    >
        <h3 id="add-contact-title"><UserPlus /> Add Contact</h3>
        <label>
          <span>Name <small>(optional)</small></span>
          <input
            type="text"
            autoComplete="name"
            placeholder="Alice"
            value={addName}
            onChange={(event) => setAddName(event.target.value)}
            className="contacts-input"
          />
        </label>
        <label>
          <span>Email</span>
          <input
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            placeholder="alice@example.com"
            value={addEmail}
            onChange={(event) => setAddEmail(event.target.value)}
            className="contacts-input"
          />
        </label>
        <div className="sheet-actions">
          <button type="button" className="button compact" onClick={() => setShowAddContact(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="button compact primary"
            disabled={busy === 'add-contact' || !addEmail.trim()}
            onClick={() => void addContact()}
          >
            {busy === 'add-contact' ? <LoaderCircle className="spin" /> : <UserPlus />}
            Add
          </button>
        </div>
    </ModalSheet>}

    {invitationDraft && <ModalSheet
      onClose={() => setInvitationDraft(null)}
      backdropClassName="sheet-backdrop"
      sheetClassName="add-contact-sheet invitation-composer"
      labelledBy="invitation-composer-title"
    >
        <h3 id="invitation-composer-title">
          <CalendarPlus /> Invite {invitationDraft.connection.peer.name}
        </h3>
        {eventsLoading
          ? <div className="sheet-loading"><LoaderCircle className="spin" /> Loading events…</div>
          : invitableEvents.length === 0
            ? <p className="empty-hint">Create a ScholarCal event first, then return here to invite this connection.</p>
            : <>
              <label>
                <span>Event</span>
                <select
                  className="contacts-input"
                  value={invitationDraft.eventId}
                  onChange={(event) => chooseInvitationEvent(event.target.value)}
                >
                  {invitableEvents.map((event) => (
                    <option key={event.id} value={event.id}>
                      {event.title} · {new Date(event.start_time).toLocaleString()}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Invitation type</span>
                <select
                  className="contacts-input"
                  value={invitationDraft.kind}
                  onChange={(event) => setInvitationDraft((previous) => previous ? {
                    ...previous,
                    kind: event.target.value as 'fixed' | 'flexible',
                  } : null)}
                >
                  <option value="fixed">Fixed time</option>
                  <option value="flexible">Flexible timeframe</option>
                </select>
              </label>
              {invitationDraft.kind === 'flexible' && <>
                <label>
                  <span>Duration (minutes)</span>
                  <input
                    className="contacts-input"
                    type="number"
                    min={15}
                    max={480}
                    step={15}
                    value={invitationDraft.durationMinutes}
                    onChange={(event) => setInvitationDraft((previous) => previous ? {
                      ...previous,
                      durationMinutes: Number(event.target.value),
                    } : null)}
                  />
                </label>
                <div className="composer-timeframe">
                  <label>
                    <span>From</span>
                    <input
                      className="contacts-input"
                      type="datetime-local"
                      value={invitationDraft.timeframeStart}
                      onChange={(event) => setInvitationDraft((previous) => previous ? {
                        ...previous,
                        timeframeStart: event.target.value,
                      } : null)}
                    />
                  </label>
                  <label>
                    <span>Until</span>
                    <input
                      className="contacts-input"
                      type="datetime-local"
                      value={invitationDraft.timeframeEnd}
                      onChange={(event) => setInvitationDraft((previous) => previous ? {
                        ...previous,
                        timeframeEnd: event.target.value,
                      } : null)}
                    />
                  </label>
                </div>
              </>}
              <label>
                <span>Message <small>(optional)</small></span>
                <textarea
                  className="contacts-input"
                  rows={3}
                  maxLength={2000}
                  placeholder="Would this work for you?"
                  value={invitationDraft.message}
                  onChange={(event) => setInvitationDraft((previous) => previous ? {
                    ...previous,
                    message: event.target.value,
                  } : null)}
                />
              </label>
            </>}
        <div className="sheet-actions">
          <button type="button" className="button compact" onClick={() => setInvitationDraft(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="button compact primary"
            disabled={
              eventsLoading
              || !invitationDraft.eventId
              || busy === `invite-${invitationDraft.connection.id}`
            }
            onClick={() => void sendInvitation()}
          >
            {busy === `invite-${invitationDraft.connection.id}`
              ? <LoaderCircle className="spin" />
              : <Send />}
            Send invitation
          </button>
        </div>
    </ModalSheet>}
  </div>
}
