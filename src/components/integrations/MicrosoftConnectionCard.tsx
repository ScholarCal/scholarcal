'use client'

import { needsAttention } from '@/lib/integrations/connectionStatus'
import { type CSSProperties, useEffect, useState } from 'react'

type MicrosoftStatus = {
  connected: boolean
  status?: 'active' | 'expired' | 'revoked'
  lastSyncAt?: string | null
  email?: string | null
  displayName?: string | null
  isPersonalAccount?: boolean
}

export function MicrosoftConnectionCard() {
  const [status, setStatus] = useState<MicrosoftStatus>({ connected: false })
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)

  useEffect(() => {
    void fetchStatus()
  }, [])

  async function fetchStatus() {
    setLoading(true)
    try {
      const res = await fetch('/api/integrations/microsoft/status', { credentials: 'include' })
      const data = await res.json()
      setStatus(data)
    } catch {
      setStatus({ connected: false })
    } finally {
      setLoading(false)
    }
  }

  async function handleSync() {
    setSyncing(true)
    try {
      await fetch('/api/integrations/microsoft/sync', { method: 'POST', credentials: 'include' })
      await fetchStatus()
    } finally {
      setSyncing(false)
    }
  }

  async function handleDisconnect() {
    if (!confirm('Disconnect Microsoft Calendar? Your synced events will remain but no new events will be imported.')) return

    setDisconnecting(true)
    try {
      await fetch('/api/integrations/microsoft/status', { method: 'DELETE', credentials: 'include' })
      setStatus({ connected: false })
    } finally {
      setDisconnecting(false)
    }
  }

  if (loading) {
    return (
      <div style={cardStyle}>
        <div style={headerStyle}><MicrosoftIcon /><span style={titleStyle}>Microsoft Calendar</span></div>
        <p style={mutedStyle}>Loading...</p>
      </div>
    )
  }

  const attention = needsAttention(status.status, status.lastSyncAt)
  if (!status.connected) {
    return (
      <div style={cardStyle}>
        <div style={headerStyle}><MicrosoftIcon /><span style={titleStyle}>Microsoft Calendar</span></div>
        <p style={mutedStyle}>Connect your Outlook or Microsoft 365 calendar.</p>
        <a href="/api/integrations/microsoft/connect" style={connectButtonStyle}>Connect Microsoft Calendar</a>
      </div>
    )
  }

  return (
    <div style={cardStyle}>
      <div style={headerStyle}>
        <MicrosoftIcon />
        <span style={titleStyle}>Microsoft Calendar</span>
        <span style={!attention ? badgeActiveStyle : badgeExpiredStyle}>
          {!attention ? 'Connected' : status.status === 'active' ? 'Sync overdue or pending' : 'Reconnect required'}
        </span>
      </div>

      {status.email && (
        <p style={mutedStyle}>{status.displayName ? `${status.displayName} (${status.email})` : status.email}</p>
      )}

      {status.isPersonalAccount && (
        <p style={warningStyle}>⚠ Personal account — Teams meeting creation requires a Microsoft 365 work/school account.</p>
      )}

      {status.lastSyncAt && (
        <p style={mutedStyle}>Last synced: {new Date(status.lastSyncAt).toLocaleString()}</p>
      )}

      {attention && (
        <a href="/api/integrations/microsoft/connect" style={connectButtonStyle}>Reconnect Outlook</a>
      )}

      <div style={actionsStyle}>
        {status.status === 'active' && (
          <button onClick={handleSync} disabled={syncing} style={secondaryButtonStyle}>
            {syncing ? 'Syncing...' : 'Sync now'}
          </button>
        )}
        <button onClick={handleDisconnect} disabled={disconnecting} style={dangerButtonStyle}>
          {disconnecting ? 'Disconnecting...' : 'Disconnect'}
        </button>
      </div>
    </div>
  )
}

function MicrosoftIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 21 21">
      <rect x="1" y="1" width="9" height="9" fill="#f25022"/>
      <rect x="11" y="1" width="9" height="9" fill="#7fba00"/>
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef"/>
      <rect x="11" y="11" width="9" height="9" fill="#ffb900"/>
    </svg>
  )
}

const cardStyle: CSSProperties = { border: '1px solid #e5e7eb', borderRadius: '8px', padding: '16px', marginBottom: '12px' }
const headerStyle: CSSProperties = { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }
const titleStyle: CSSProperties = { fontWeight: 600, fontSize: '15px' }
const mutedStyle: CSSProperties = { color: '#6b7280', fontSize: '13px', margin: '4px 0' }
const warningStyle: CSSProperties = { color: '#d97706', fontSize: '13px', margin: '4px 0' }
const actionsStyle: CSSProperties = { display: 'flex', gap: '8px', marginTop: '12px' }
const connectButtonStyle: CSSProperties = { display: 'inline-block', marginTop: '10px', padding: '8px 16px', background: '#0078d4', color: 'white', borderRadius: '4px', textDecoration: 'none', fontSize: '13px', fontWeight: 500 }
// Explicit text colors: without them, dark mode's UA button color (white)
// lands on the light backgrounds and the labels disappear.
const secondaryButtonStyle: CSSProperties = { padding: '6px 12px', background: '#f3f4f6', color: '#111827', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '13px', cursor: 'pointer' }
const dangerButtonStyle: CSSProperties = { padding: '6px 12px', background: 'transparent', border: '1px solid #ef4444', color: '#ef4444', borderRadius: '4px', fontSize: '13px', cursor: 'pointer' }
const badgeActiveStyle: CSSProperties = { marginLeft: 'auto', padding: '2px 8px', background: '#dcfce7', color: '#16a34a', borderRadius: '9999px', fontSize: '11px', fontWeight: 500 }
const badgeExpiredStyle: CSSProperties = { marginLeft: 'auto', padding: '2px 8px', background: '#fef3c7', color: '#d97706', borderRadius: '9999px', fontSize: '11px', fontWeight: 500 }
