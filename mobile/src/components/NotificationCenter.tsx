import { useCallback, useEffect, useRef, useState } from 'react'
import { ContractNotificationActions } from './ContractNotificationActions'
import { ModalSheet } from './ModalSheet'
import { createPortal } from 'react-dom'
import { Bell, X } from 'lucide-react'
import { apiJson } from '../lib/api'
import { contractTap, holdContract } from '../lib/contracts'
import { deepLinkFromPushData } from '../lib/deepLinks'
import type { DeepLinkTarget } from '../types'
import type { InAppNotification } from '../../../lib/notifications/inApp'
import type { PendingRequest } from '../../../lib/requests/pendingRequests'
import { ReminderContent } from '../../../src/components/notifications/EventCountdown'
import { InvitationInbox } from '../../../src/components/notifications/InvitationInbox'
import { InvitationNoticeButtons } from '../../../src/components/notifications/InvitationButtons'
import { invitationDestination } from '../lib/invitationDestination'
import { separateNotices } from '../../../lib/requests/notificationInvitation'
import { NOTIFICATIONS_CHANGED } from '../../../lib/requests/invitationActions'
import { useMobileAuth } from '../AuthContext'

export function NotificationCenter({ onOpen }: { onOpen: (target: DeepLinkTarget) => void }) {
  const { user } = useMobileAuth()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<InAppNotification[]>([])
  const [count, setCount] = useState(0)
  const [error, setError] = useState('')
  const accountRef = useRef(user?.id ?? null)
  const refresh = useCallback(async () => {
    const account = accountRef.current
    try {
      const [inbox, invitations] = await Promise.all([
        apiJson<{ notifications: InAppNotification[] }>('/api/notifications/in-app'),
        apiJson<{ requests: PendingRequest[] }>('/api/requests'),
      ])
      // A response started under the previous account must not land.
      if (account !== accountRef.current) return
      const visible = separateNotices(inbox.notifications, invitations.requests)
      setItems(visible); setCount(visible.length + invitations.requests.length); setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Notifications could not be loaded.') }
  }, [])
  // Account switch: drop the previous account's notifications before the new
  // account's first refresh (which may fail) so they are never shown.
  useEffect(() => {
    accountRef.current = user?.id ?? null
    setItems([]); setCount(0); setError('')
  }, [user?.id])
  useEffect(() => {
    let active = true
    const load = () => { if (active && document.visibilityState !== 'hidden') void refresh() }
    load(); const timer = window.setInterval(load, 15_000)
    window.addEventListener('focus', load); window.addEventListener(NOTIFICATIONS_CHANGED, load)
    return () => { active=false; clearInterval(timer); window.removeEventListener('focus', load); window.removeEventListener(NOTIFICATIONS_CHANGED, load) }
  }, [refresh, user?.id])
  const read = async (item: InAppNotification) => {
    try {
      await apiJson('/api/notifications/in-app', { method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id:item.id,status:'read'}) })
      setItems(current => current.filter(row => row.id !== item.id)); window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not mark as read.') }
  }
  return <>
    <button className="fab-bubble primary notification-launcher" aria-label={`Notifications${count ? `, ${count} unread` : ''}`} onClick={() => { setOpen(true); void refresh() }}><Bell />{count > 0 && <span className="tab-badge">{count > 99 ? '99+' : count}</span>}</button>
    {open && createPortal(<ModalSheet onClose={() => setOpen(false)} backdropClassName="mobile-notification-backdrop"
      sheetClassName="mobile-notification-panel" labelledBy="mobile-notification-title" showHandle={false}>
      <header><h2 id="mobile-notification-title">Notifications</h2><button autoFocus type="button" className="icon-button" aria-label="Close notifications" onClick={() => setOpen(false)}><X /></button></header>
      {error && <p role="alert" className="notice error">{error} <button onClick={() => void refresh()}>Retry</button></p>}
      <InvitationInbox request={apiJson} identity={user?.id ?? null}
        onOpenEvent={id => { setOpen(false); onOpen({ tab: 'contacts', entityId: id }) }} />
      {count === 0 && !error && <p>All caught up.</p>}
      {items.map(item => <article key={item.id} className="invitation-card"><ReminderContent item={item} /><small>{new Date(item.sent_at ?? item.scheduled_for).toLocaleString()}</small>
        <ContractNotificationActions payload={item.payload} onOpen={() => setOpen(false)} />
        <InvitationNoticeButtons payload={item.payload} request={apiJson} onAnswered={() => void read(item)}
          onOpen={invitation => { setOpen(false); onOpen(invitationDestination({ invitation, action: 'reschedule' })) }} />
        <div className="invitation-actions"><button type="button" onClick={() => { const contract=contractTap('tap',item.payload ?? {}); if(contract){setOpen(false);holdContract(contract);return} const target=deepLinkFromPushData(item.payload ?? {}); if (target) { setOpen(false); onOpen(target) } }}>Open</button><button type="button" onClick={() => void read(item)}>Mark read</button></div></article>)}
    </ModalSheet>, document.body)}
  </>
}
