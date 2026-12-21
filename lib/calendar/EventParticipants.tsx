'use client'

import { useEffect, useState } from 'react'
import { fixedInvitation, type Participant } from './participants'

type Connection = { id: string; status: string; peer: { name: string; email: string } }
type Roster = { participants: Participant[]; canInvite: boolean }
type RequestJson = <T>(path: string, init?: RequestInit) => Promise<T>

const webRequest: RequestJson = async (path, init) => {
  const response = await fetch(path, { cache: 'no-store', ...init })
  if (!response.ok) throw new Error('Request failed')
  return response.json()
}

const border = '1px solid color-mix(in srgb, currentColor 16%, transparent)'
const action = { fontWeight: 600, fontSize: 13, padding: '8px 4px', color: 'inherit' }

export function EventParticipants({ id, request = webRequest, readOnly }: {
  id: string
  request?: RequestJson
  readOnly?: boolean
}) {
  const [roster, setRoster] = useState<Roster>()
  const [contacts, setContacts] = useState<Connection[]>()
  const [selection, setSelection] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const validId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)

  useEffect(() => {
    if (!validId) return
    let live = true
    setError('')
    void request<Roster>(`/api/events/${id}/participants`)
      .then(data => { if (live) setRoster(data) })
      .catch(() => { if (live) setError('Could not load participants.') })
    return () => { live = false }
  }, [id, request, revision, validId])

  async function chooseContact() {
    setError('')
    setBusy(true)
    try {
      const data = await request<{ connections: Connection[] }>('/api/contacts/connections')
      setContacts(data.connections.filter(c => c.status === 'active'
        && !roster?.participants.some(p => p.connectionId === c.id)))
    } catch { setError('Could not load contacts. Try again.') }
    finally { setBusy(false) }
  }

  async function invite() {
    if (!selection || busy) return
    setBusy(true)
    setError('')
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
      await request('/api/calendar-invitations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fixedInvitation(id, selection, timezone)),
      })
      setSelection('')
      setContacts(undefined)
      setRoster(undefined)
      setRevision(value => value + 1)
    } catch { setError('Could not send this invitation. Try again.') }
    finally { setBusy(false) }
  }

  if (!validId) return null
  const people = roster?.participants ?? []
  return (
    <section aria-label="Participants" style={{ display: 'grid', gap: 6, fontSize: 14, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong>Participants{people.length ? ` · ${people.length}` : ''}</strong>
        {!readOnly && roster?.canInvite && (
          <button type="button" style={action} disabled={busy} onClick={() => {
            if (contacts) { setContacts(undefined); setSelection(''); setError('') }
            else void chooseContact()
          }}>{contacts ? 'Cancel' : '+ Invite contact'}</button>
        )}
      </div>
      {!error && !people.length && <small style={{ opacity: 0.75 }}>{roster ? 'No participants listed' : 'Loading…'}</small>}
      <div style={{ maxHeight: 210, overflowY: 'auto' }}>
        {people.map(person => (
          <div key={person.source + (person.connectionId || person.email)}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderTop: border }}>
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <span>{person.name || person.email}</span>
              <small style={{ display: 'block', opacity: 0.72 }}>{person.source}{person.name ? ' · ' + person.email : ''}</small>
            </div>
            {person.status && <span style={{
              fontSize: 12, textTransform: 'capitalize', border, borderRadius: 16, padding: '2px 8px',
              background: person.status === 'accepted' ? '#10b98121' : person.status === 'declined' ? '#ef444421' : '#94a3b81a',
            }}>{person.status.replace(/_/g, ' ')}</span>}
          </div>
        ))}
      </div>
      {contacts && (contacts.length ? (
        <>
          <small>Invite a ScholarCal contact for the saved event time.</small>
          <div style={{ display: 'flex', gap: 8 }}>
            <select aria-label="ScholarCal contact" value={selection} onChange={e => setSelection(e.target.value)}
              disabled={busy} style={{ minWidth: 0, flex: 1, border, borderRadius: 8, padding: 8, color: 'inherit', background: 'transparent' }}>
              <option value="">Choose a contact</option>
              {contacts.map(c => <option key={c.id} value={c.id}>{c.peer.name || c.peer.email}</option>)}
            </select>
            <button type="button" style={action} disabled={!selection || busy} onClick={() => void invite()}>
              {busy ? 'Sending…' : 'Send invite'}
            </button>
          </div>
        </>
      ) : <small>No other connected contacts to invite.</small>)}
      {error && <small role="alert">{error} {!roster && <button type="button" style={action} onClick={() => setRevision(n => n + 1)}>Retry</button>}</small>}
    </section>
  )
}
