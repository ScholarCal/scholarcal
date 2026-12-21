'use client'

import { useState } from 'react'

type Props = {
  create: (includeNotes: boolean) => Promise<string>
  revoke: () => Promise<unknown>
  send: (url: string) => Promise<void>
  buttonClass: string
}

export function EventSharePanel({ create, revoke, send, buttonClass }: Props) {
  const [notes, setNotes] = useState(false)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function run(action: 'create' | 'revoke' | 'send') {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'revoke') {
        await revoke()
        setUrl('')
        setMessage('All links revoked. Saved copies are unchanged.')
      } else if (action === 'create') {
        setUrl(await create(notes))
      } else {
        // Web Share requires a fresh user gesture after the server round trip.
        await send(url)
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        setMessage(error instanceof Error ? error.message : 'Unable to share this event.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'grid', gap: 10, fontSize: 13, padding: '10px 0' }}>
      <p>Anyone with the link can see the saved time, location and meeting link.</p>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" style={{ width: 16, height: 16 }} checked={notes} disabled={busy}
          onChange={e => { setNotes(e.target.checked); setUrl(''); setMessage('') }} />
        Include notes on this link
      </label>
      {url && <input aria-label="Event link" readOnly value={url} onFocus={e => e.target.select()}
        style={{ width: '100%', minWidth: 0, color: 'inherit', background: 'transparent' }} />}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(url ? 'send' : 'create')}>
          {url ? 'Share link' : 'Create link'}
        </button>
        <button type="button" disabled={busy} style={{ color: '#dc5252' }}
          onClick={() => { if (window.confirm('Revoke all links to this event?')) void run('revoke') }}>
          Revoke all links
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  )
}
