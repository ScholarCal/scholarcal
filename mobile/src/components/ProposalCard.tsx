import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, LoaderCircle, RefreshCw, Send } from 'lucide-react'
import type { AgentNotification } from '../types'
import { apiJson, postJson } from '../lib/api'
import {
  consumeTap, decisionForTap, manualSlot, openSlots, platformSlots, proposalRequest,
  type Candidate, type Decision, type ProposalTap, type Slot,
} from '../lib/proposals'

type Details = {
  negotiation: { title?: string; status: string; duration_minutes: number; host_agent_id: string; metadata?: { pendingMove?: unknown } }
  candidates: Candidate[]
}

function range(slot: Pick<Slot, 'start_time' | 'end_time'>) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).formatRange(new Date(slot.start_time), new Date(slot.end_time))
}

export function ProposalCard({ message, bookingId, tap, onSent }: {
  tap?: ProposalTap
  onSent: () => void
} & ({ message: AgentNotification; bookingId?: never } | { message?: never; bookingId: string })) {
  const id = message ? message.id : bookingId
  const booking = bookingId ?? (typeof message?.payload.negotiation_id === 'string' ? message.payload.negotiation_id : null)
  const path = booking ? `/api/agent-bookings/negotiations/${encodeURIComponent(booking)}` : null
  const [details, setDetails] = useState<Details>()
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [suggestions, setSuggestions] = useState<Slot[]>([])
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)

  useEffect(() => {
    if (!path) return
    let active = true
    setError('')
    void apiJson<{ data: Details }>(path).then(({ data }) => {
      if (active) setDetails(data)
    }).catch(() => { if (active) setError('Could not load proposed times.') })
    return () => { active = false }
  }, [path, retry])

  const { negotiation, candidates = [] } = details ?? {}
  const closed = booking ? negotiation && (!['proposed', 'countered'].includes(negotiation.status)
    || (bookingId && !!negotiation.metadata?.pendingMove)) : message?.status !== 'pending'
  const slots = negotiation
    ? openSlots(negotiation.status, candidates).filter(c => !c.proposed_by_agent_id || c.proposed_by_agent_id !== negotiation.host_agent_id)
    : message ? platformSlots(message) : []
  const duration = negotiation?.duration_minutes || Number(message?.payload.durationMinutes)
    || (slots[0] && (Date.parse(slots[0].end_time) - Date.parse(slots[0].start_time)) / 60000) || 30
  const manual = manualSlot(value, duration)

  const send = useCallback(async (choice: Decision) => {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const req = proposalRequest(booking, id, slots, choice)
      const response = await apiJson<{ success: boolean; message?: string }>(req.path, {
        method: req.method, body: JSON.stringify(req.body),
      })
      if (!response.success) throw new Error(response.message || 'Could not send your response.')
      setResult(choice.decision === 'accept' ? 'Meeting accepted.' : choice.decision === 'decline'
        ? 'Proposal declined.' : 'New time sent.')
      onSent()
    } catch (cause) {
      sending.current = false
      setError(cause instanceof Error ? cause.message : 'Could not send your response.')
    } finally {
      setBusy(false)
    }
  }, [booking, id, slots, onSent])

  const findTimes = useCallback(async () => {
    setError('')
    setBusy(true)
    try {
      const { slots } = await postJson<{ slots: Slot[] }>(path
        ? `${path}/counter-suggest`
        : `/api/agent-bookings/negotiations/${encodeURIComponent(id)}/counter-suggest?source=platform`, {})
      setSuggestions(slots)
    } catch {
      setError('Couldn’t find other openings. Choose a time below.')
    } finally {
      setBusy(false)
    }
  }, [path, id])

  useEffect(() => {
    if (!tap || tap.id !== id || !!tap.bookingOnly !== !!bookingId || (booking && !details) || !consumeTap(tap)) return
    if (closed || result || tap.action === 'open') return
    if (tap.action === 'suggest') { setEditing(true); void findTimes(); return }
    const choice = decisionForTap(tap, slots)
    if (choice) void send(choice)
    else setError('That time is no longer available. Review the proposal below.')
  }, [tap, id, booking, bookingId, details, closed, result, slots, send, findTimes])

  return <div className="agent-proposal" aria-live="polite">
    {bookingId && <strong>{negotiation?.title || 'Meeting proposal'}</strong>}
    {['message', 'description', 'reason'].map(key => {
      const text = message?.payload[key]
      return typeof text === 'string' && text
        ? <p key={key} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</p> : null
    })}
    {error && <p role="alert">{error}</p>}
    {result || closed ? <p>{result || 'This proposal is closed.'}</p>
      : booking && !details ? error
        ? <button type="button" onClick={() => setRetry(n => n + 1)}>Retry</button>
        : <LoaderCircle className="spin" aria-label="Loading times" />
      : <>
        {!editing && slots.map(slot => <div className="proposal-option" key={slot.id}>
          <time dateTime={slot.start_time}>{range(slot)}</time>
          <button disabled={busy} onClick={() => void send({ decision: 'accept', candidateId: slot.id })}>
            <Check /> Accept
          </button>
        </div>)}
        {!editing && !slots.length && <p>No open times left.</p>}
        {editing && <>
          <strong>Suggest another time · {duration} min</strong>
          <button disabled={busy} onClick={() => void findTimes()}><RefreshCw /> Find free times</button>
          {suggestions.map(slot => <div className="proposal-option" key={slot.start_time}>
            <time dateTime={slot.start_time}>{range(slot)}</time>
            <button disabled={busy} onClick={() => void send({ decision: 'counter', slot })}><Send /> Send</button>
          </div>)}
          <label>Choose a time · {Intl.DateTimeFormat().resolvedOptions().timeZone}
            <input type="datetime-local" value={value} onChange={event => setValue(event.target.value)} />
          </label>
          <button className="proposal-submit" disabled={busy || !manual || Date.parse(manual.start_time) <= Date.now()}
            onClick={() => manual && void send({ decision: 'counter', slot: manual })}><Send /> Send suggestion</button>
        </>}
        <div className="proposal-controls">
          {duration > 0 && <button disabled={busy} onClick={() => { setError(''); setEditing(!editing) }}>
            {editing ? 'Back to proposal' : 'Suggest another time'}
          </button>}
          {!editing && <button className="proposal-decline" disabled={busy} onClick={() => void send({ decision: 'decline' })}>Decline</button>}
        </div>
      </>}
  </div>
}
