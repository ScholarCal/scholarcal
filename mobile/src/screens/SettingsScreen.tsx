import { AgentJobs } from '../../../src/components/agents/AgentJobs'
import { AgentJobSheet } from '../components/AgentJobSheet'
import { needsAttention } from '../../../lib/integrations/connectionStatus'
import { useCallback, useEffect, useState } from 'react'
import { Browser } from '@capacitor/browser'
import { Bell, CalendarDays, CheckCircle2, CircleHelp, ExternalLink, FileText, LogOut, RefreshCw, ShieldAlert, ShieldCheck, Unplug, UserPlus } from 'lucide-react'
import type { IntegrationConnection } from '../types'
import { apiJson, API_ORIGIN, patchJson, postJson } from '../lib/api'
import {
  PERSONAL_CALENDAR_ID,
  createSharedCalendar,
  fetchSharedCalendars,
  readHiddenCalendarIds,
  publishHiddenCalendarIds,
  toggleCalendarHidden,
  type SharedCalendar,
} from '../lib/sharedCalendars'
import { canShareCalendar } from '../lib/calendarSharing'
import { CalendarSharingSheet } from '../components/CalendarSharingSheet'
import { checkNativePushPermission, clearDeliveredNotifications, enableDeviceReminders, refreshPushTokenForTest, releaseDevicePush } from '../lib/native'
import { derivePushSettingState, type PushPermission } from '../lib/pushSettingState'
import { loadSettingsAndIntegrations, nextNotifyPush } from '../lib/settingsLoad'
import { describeTestNotificationResponse, type TestNotificationResponse } from '../../../lib/notifications/testNotificationSummary'
import { supabase } from '../lib/auth'
import { useMobileAuth } from '../AuthContext'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { ModalSheet } from '../components/ModalSheet'
import { BackgroundPicker } from '../../../src/components/appearance/BackgroundPicker'
import { NativeSubscriptionSection } from '../components/NativeSubscriptionSection'
import { CalendarFeedsSection } from '../components/CalendarFeedsSection'
import { CountdownBannerSetting } from '../components/CountdownBannerSetting'
import { AiPermissionSection } from '../components/AiPermissionSection'
import { canPreviewCountdown, previewCountdown, releaseLiveActivityTokens } from '../lib/liveCountdown'
import { ALL_TEST_VARIANTS, DEFAULT_TEST_VARIANT, TEST_NOTIFICATION_VARIANTS } from '../../../lib/notifications/testVariants'

type ExternalCalendar = {
  id: string
  externalId: string
  name: string
  provider: 'google' | 'microsoft'
  syncEnabled: boolean
  writable: boolean
  isPrimary: boolean
  isWriteDefault: boolean
  useForAvailability: boolean
}
const TIMEZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Phoenix', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo', 'UTC']

function IntegrationRow({ name, provider, connection, busy, onConnect, onDisconnect, onSync }: {
  name: string; provider: 'google' | 'microsoft'; connection?: IntegrationConnection; busy: boolean
  onConnect: () => void; onDisconnect: () => void; onSync: () => void
}) {
  const connected = connection?.status === 'active'
  const stale = connected && needsAttention(connection.status, connection.lastSyncAt)
  return <article className="setting-row integration-row"><div className={`provider-mark ${provider}`}>{name[0]}</div><div className="setting-main"><strong>{name}</strong><small>{stale ? 'Sync overdue or pending' : connected ? connection?.email || 'Connected' : connection?.status === 'expired' ? 'Connection expired' : 'Not connected'}</small></div>
    {stale && <button className="button compact primary" disabled={busy} onClick={onConnect}>{provider === 'microsoft' ? 'Reconnect Outlook' : 'Reconnect Google'}</button>}
    {connected ? <div className="inline-actions"><button className="icon-button" disabled={busy} aria-label={`Sync ${name}`} onClick={onSync}><RefreshCw className={busy ? 'spin' : ''} /></button><button className="icon-button" disabled={busy} aria-label={`Disconnect ${name}`} onClick={onDisconnect}><Unplug /></button></div>
      : <button className="button compact primary" disabled={busy} onClick={onConnect}><ExternalLink /> {connection ? (provider === 'microsoft' ? 'Reconnect Outlook' : 'Reconnect Google') : 'Connect'}</button>}
  </article>
}

export function SettingsScreen({ notice, focusSubscriptions = false }: { notice?: string; focusSubscriptions?: boolean }) {
  const [agentJob, setAgentJob] = useState<string>()
  const online = useOnlineStatus()
  const { user } = useMobileAuth()
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [connections, setConnections] = useState<IntegrationConnection[]>([])
  const [calendars, setCalendars] = useState<ExternalCalendar[]>([])
  const [sharedCalendars, setSharedCalendars] = useState<SharedCalendar[]>([])
  const [sharingCalendar, setSharingCalendar] = useState<SharedCalendar | null>(null)
  const [newCalendarName, setNewCalendarName] = useState<string | null>(null)
  const [hiddenCalendarIds, setHiddenCalendarIds] = useState<Set<string>>(() => readHiddenCalendarIds())
  const [busy, setBusy] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(notice ?? null)
  const [testVariant, setTestVariant] = useState<string>(DEFAULT_TEST_VARIANT)
  const [error, setError] = useState<string | null>(null)
  const [canvasOpen, setCanvasOpen] = useState(false)
  const [canvasDomain, setCanvasDomain] = useState('')
  const [canvasToken, setCanvasToken] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteText, setDeleteText] = useState('')
  const [pushPermission, setPushPermission] = useState<PushPermission | null>(null)
  const [notifyPush, setNotifyPush] = useState<boolean | null>(null)
  const pushState = derivePushSettingState({ permission: pushPermission, notifyPush })

  const load = useCallback(async () => {
    if (!navigator.onLine) return
    try {
      // Settled independently: an integrations failure must not hide notify_push.
      const loaded = await loadSettingsAndIntegrations<IntegrationConnection>(apiJson)
      if (loaded.timezone) setTimezone(loaded.timezone)
      setNotifyPush((current) => nextNotifyPush(current, loaded.notifyPush))
      if (loaded.connections) setConnections(loaded.connections)
      if (loaded.error) setError(loaded.error)
      // A shared-calendar failure must not blank the rest of settings.
      setSharedCalendars(await fetchSharedCalendars().catch(() => []))
      const result = await apiJson<{ calendars: ExternalCalendar[] }>('/api/unified/calendars').catch(() => ({ calendars: [] }))
      setCalendars(result.calendars.filter((calendar) => calendar.provider === 'google' || calendar.provider === 'microsoft'))
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load settings.') }
  }, [])
  useEffect(() => { void load() }, [load, online, notice])
  useEffect(() => { if (notice) setStatus(notice) }, [notice])
  // Read the OS permission now and whenever the app comes back to the
  // foreground (native.ts re-dispatches 'focus' on resume), so a change made
  // in the iOS Settings app shows up without reopening this screen.
  const refreshPushPermission = useCallback(async () => { setPushPermission(await checkNativePushPermission()) }, [])
  useEffect(() => {
    void refreshPushPermission()
    const onFocus = () => { void refreshPushPermission() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refreshPushPermission])

  const perform = async (key: string, action: () => Promise<void>, success?: string) => {
    setBusy(key); setError(null); setStatus(null)
    try { await action(); if (success) setStatus(success); await load() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Something went wrong.') }
    finally { setBusy(null) }
  }
  const connect = (provider: 'google' | 'microsoft') => perform(`connect-${provider}`, async () => {
    const result = await postJson<{ authorizationUrl: string }>('/api/integrations/oauth/native/start', { provider, capability: 'calendar' })
    await Browser.open({ url: result.authorizationUrl, presentationStyle: 'popover' })
  })
  const disconnect = (provider: 'google' | 'microsoft') => perform(`disconnect-${provider}`, async () => {
    await postJson('/api/integrations/disconnect', { provider })
  }, `${provider === 'google' ? 'Google' : 'Outlook'} disconnected.`)
  const sync = (provider: 'google' | 'microsoft') => perform(`sync-${provider}`, async () => {
    await postJson(`/api/integrations/${provider}/sync`, {})
  }, `${provider === 'google' ? 'Google' : 'Outlook'} sync finished.`)
  const saveTimezone = (value: string) => {
    setTimezone(value)
    void perform('timezone', async () => { await patchJson('/api/settings', { timezone: value }) }, 'Timezone saved.')
  }
  const connectCanvas = () => perform('canvas', async () => {
    await postJson('/api/integrations/canvas/token', { canvas_domain: canvasDomain, canvas_access_token: canvasToken })
    setCanvasOpen(false); setCanvasDomain(''); setCanvasToken('')
  }, 'Canvas connected.')
  const enablePush = () => perform('push', async () => {
    try {
      await enableDeviceReminders()
    } finally {
      // A refusal turns the row into the Settings-app guidance.
      void refreshPushPermission()
    }
    // Flip the row to On immediately; load() re-reads both afterwards.
    setPushPermission('granted')
    setNotifyPush(true)
  }, 'Push notifications enabled.')
  // NTF-012: push a test to every registered device and say which ones work.
  const sendTestPush = () => perform('push-test', async () => {
    // NTF-018: a new build can hold a new token; register it before testing.
    await refreshPushTokenForTest()
    const result = await postJson<TestNotificationResponse>('/api/notifications/test', { variant: testVariant })
    setStatus(describeTestNotificationResponse(result))
  })
  // NTF-019: a sample countdown on the Lock Screen and Dynamic Island.
  const showSampleCountdown = () => perform('countdown-test', () => previewCountdown(),
    'Sample countdown started. Lock the phone or go to the Home Screen to see it. It counts down for 5 minutes; swipe it away if it stays afterwards.')
  const testVariantHint = testVariant === ALL_TEST_VARIANTS
    ? 'Sends one of each type to your registered devices.'
    : TEST_NOTIFICATION_VARIANTS.find((variant) => variant.id === testVariant)?.lookFor ?? ''

  /**
   * Makes a calendar and opens sharing on it straight away.
   *
   * Creating one is never the goal in itself — the reason to make a calendar
   * here is to put somebody on it, so the sheet follows without a second trip
   * through Settings.
   */
  const createAndShare = async () => {
    const name = newCalendarName?.trim()
    if (!name) return
    setBusy('new-calendar')
    setError(null)
    try {
      const calendar = await createSharedCalendar({ name })
      setSharedCalendars((current) => [...current, calendar])
      setNewCalendarName(null)
      setSharingCalendar(calendar)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create that calendar.')
    } finally {
      setBusy(null)
    }
  }

  const toggleSharedCalendarVisible = (calendarId: string) => {
    setHiddenCalendarIds((current) => {
      const next = toggleCalendarHidden(current, calendarId)
      // Publish, not just write: the calendar screen and the picker above the
      // tab bar both listen, so a change here shows up wherever it is visible.
      publishHiddenCalendarIds(next)
      return next
    })
  }

  const toggleCalendar = (calendar: ExternalCalendar) => {
    void perform(`calendar-${calendar.externalId}`, async () => {
      await patchJson(`/api/integrations/calendars/${calendar.id}`, { sync_enabled: !calendar.syncEnabled })
    }, `${calendar.name} ${calendar.syncEnabled ? 'hidden' : 'enabled'}.`)
  }
  const toggleCalendarPreference = (calendar: ExternalCalendar, field: 'is_write_default' | 'use_for_availability', value: boolean) => {
    void perform(`calendar-${calendar.id}-${field}`, async () => {
      await patchJson(`/api/integrations/calendars/${calendar.id}`, { [field]: value })
    }, `${calendar.name} preference saved.`)
  }
  // NTF-017: release this phone's countdown-banner tokens while the session still authenticates.
  // NTF-022: and this phone's push token, so a signed-out phone gets no notifications.
  // NTF-023: and clear what this account already delivered to Notification Center.
  const signOut = async () => {
    await releaseDevicePush()
    await clearDeliveredNotifications()
    await releaseLiveActivityTokens((path, body) => apiJson(path, { method: 'DELETE', body: JSON.stringify(body) }))
    await supabase.auth.signOut({ scope: 'local' })
  }
  // Deleting the account removes its push tokens on the server (they cascade
  // with the user); the phone still has to drop what it already shows.
  const deleteAccount = () => perform('delete-account', async () => {
    await apiJson('/api/account', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmation: 'DELETE' }) })
    await clearDeliveredNotifications()
    await supabase.auth.signOut()
  })
  const openPublicPage = (path: '/terms' | '/privacy' | '/contact') => {
    void Browser.open({ url: `${API_ORIGIN}${path}`, presentationStyle: 'popover' })
  }

  const google = connections.find((item) => item.provider === 'google')
  const microsoft = connections.find((item) => item.provider === 'microsoft')
  const canvas = connections.find((item) => item.provider === 'canvas')
  const canvasStale = canvas?.status === 'active' && needsAttention(canvas.status, canvas.lastSyncAt)

  return <div className="screen-content settings-screen">
    <header className="screen-header"><div><p className="eyebrow">SETTINGS</p><h1>Your ScholarCal</h1><p className="muted">{user?.email}</p></div></header>
    {!online ? <div className="notice">Reconnect to change settings or integrations.</div> : null}
    {status ? <div className="notice success"><CheckCircle2 /> {status}</div> : null}{error ? <div className="notice error">{error}</div> : null}
    <NativeSubscriptionSection focus={focusSubscriptions} />
    <section className="settings-section"><h2>General</h2><article className="setting-row"><div className="setting-main"><strong>Timezone</strong><small>Used for events and assistant scheduling</small></div><select disabled={!online || busy === 'timezone'} value={timezone} onChange={(e) => saveTimezone(e.target.value)}>{!TIMEZONES.includes(timezone) ? <option>{timezone}</option> : null}{TIMEZONES.map((item) => <option key={item}>{item}</option>)}</select></article></section>
    <section className="settings-section"><h2>Background</h2><p className="muted">Choose a background for ScholarCal. It syncs with your account and the Chrome extension.</p><BackgroundPicker /></section>
    <section className="settings-section"><h2>Notifications</h2><article className="setting-row"><Bell /><div className="setting-main"><strong>Push notifications</strong><small>{pushState === 'on' ? 'On for this device' : pushState === 'denied' ? 'Notifications are off for ScholarCal. iOS will not ask again: Open Settings → ScholarCal → Notifications and turn on Allow Notifications.' : 'Get event and task reminders on this device'}</small></div>{pushState === 'on' ? <span className="setting-status success" aria-label="Push notifications on"><CheckCircle2 /> On</span> : pushState === 'denied' ? <span className="setting-status muted">Open Settings</span> : <button className="button compact secondary" disabled={!online || busy === 'push' || pushState === 'checking'} onClick={() => void enablePush()}>{busy === 'push' ? 'Enabling…' : 'Enable'}</button>}</article><CountdownBannerSetting online={online} /><article className="setting-row"><Bell /><div className="setting-main"><strong>Test notification</strong><small>{testVariantHint}</small><select className="setting-select" aria-label="Notification type to test" value={testVariant} onChange={(event) => setTestVariant(event.target.value)}>{TEST_NOTIFICATION_VARIANTS.map((variant) => <option key={variant.id} value={variant.id}>{variant.label}</option>)}<option value={ALL_TEST_VARIANTS}>All types</option></select></div><button className="button compact secondary" disabled={!online || busy === 'push-test'} onClick={() => void sendTestPush()}>{busy === 'push-test' ? 'Sending…' : 'Send test'}</button></article>{canPreviewCountdown() ? <article className="setting-row"><Bell /><div className="setting-main"><strong>Countdown banner preview</strong><small>Shows a sample 5-minute countdown on the Lock Screen and Dynamic Island</small></div><button className="button compact secondary" disabled={busy === 'countdown-test'} onClick={() => void showSampleCountdown()}>{busy === 'countdown-test' ? 'Starting…' : 'Show'}</button></article> : null}</section>
    <div className="settings-section"><AgentJobs request={apiJson} onOpen={setAgentJob} /></div>
    {agentJob && <AgentJobSheet id={agentJob} onClose={() => setAgentJob(undefined)} />}
    <section className="settings-section"><h2>Integrations</h2>
      <IntegrationRow name="Google Calendar" provider="google" connection={google} busy={!!busy?.includes('google')} onConnect={() => void connect('google')} onDisconnect={() => void disconnect('google')} onSync={() => void sync('google')} />
      <IntegrationRow name="Outlook Calendar" provider="microsoft" connection={microsoft} busy={!!busy?.includes('microsoft')} onConnect={() => void connect('microsoft')} onDisconnect={() => void disconnect('microsoft')} onSync={() => void sync('microsoft')} />
      <article className="setting-row integration-row"><div className="provider-mark canvas">C</div><div className="setting-main"><strong>Canvas LMS (optional API)</strong><small>{canvasStale ? 'Sync overdue or pending' : canvas?.status === 'active' ? 'Connected' : 'Calendar links work without a token'}</small></div>{canvas?.status === 'active' ? <button className="icon-button" disabled={busy === 'canvas-disconnect'} aria-label="Disconnect Canvas" onClick={() => void perform('canvas-disconnect', async () => { await postJson('/api/integrations/disconnect', { provider: 'canvas' }) }, 'Canvas disconnected.')}><Unplug /></button> : <button className="button compact primary" disabled={!online} onClick={() => setCanvasOpen((value) => !value)}>{canvas ? 'Reconnect Canvas' : 'Connect'}</button>}</article>
      {canvasStale && <button className="button compact primary" disabled={!online} onClick={() => setCanvasOpen(value => !value)}>Reconnect Canvas</button>}
      {canvasOpen ? <div className="inline-form"><label>Canvas domain<input placeholder="school.instructure.com" value={canvasDomain} onChange={(e) => setCanvasDomain(e.target.value)} /></label><label>Access token<input type="password" value={canvasToken} onChange={(e) => setCanvasToken(e.target.value)} /></label><button className="button primary" disabled={busy === 'canvas' || canvasToken.trim().length < 20 || !canvasDomain.trim()} onClick={() => void connectCanvas()}>Save Canvas connection</button></div> : null}
    </section>
    <section className="settings-section"><h2>Shared calendars</h2><p className="muted">Choose which calendars draw on this device. Hiding one here only affects this phone, and never changes who can see the calendar.</p><article className="setting-row" key={PERSONAL_CALENDAR_ID}><CalendarDays /><div className="setting-main"><strong>Personal</strong><small>Your own events</small></div><label className="switch" title="Show on this device"><input type="checkbox" checked={!hiddenCalendarIds.has(PERSONAL_CALENDAR_ID)} onChange={() => toggleSharedCalendarVisible(PERSONAL_CALENDAR_ID)} /><span /></label></article>{sharedCalendars.map((calendar) => <article className="setting-row" key={calendar.id}><CalendarDays /><div className="setting-main"><strong>{calendar.name}</strong><small>{calendar.role === 'owner' ? 'Shared by you' : `Shared with you \u00b7 ${calendar.role}`}</small></div>{/* Only an owner decides who else sees a calendar, so only an owner
          gets the control. Everyone still gets the visibility switch. */}
      {canShareCalendar(calendar.role) ? <button className="button secondary compact" onClick={() => setSharingCalendar(calendar)}><UserPlus size={15} /> Share</button> : null}<label className="switch" title="Show on this device"><input type="checkbox" checked={!hiddenCalendarIds.has(calendar.id)} onChange={() => toggleSharedCalendarVisible(calendar.id)} /><span /></label></article>)}
      {newCalendarName === null
        ? <button className="button secondary full" onClick={() => setNewCalendarName('')}><UserPlus size={16} /> New shared calendar</button>
        : <div className="inline-form"><label>Calendar name<input autoFocus value={newCalendarName} placeholder="Work" onChange={(event) => setNewCalendarName(event.target.value)} /></label><div className="inline-actions"><button className="button primary grow" disabled={busy === 'new-calendar' || !newCalendarName.trim()} onClick={() => void createAndShare()}>Create and share</button><button className="button secondary" onClick={() => setNewCalendarName(null)}>Cancel</button></div></div>}
    </section>
    {calendars.length ? <section className="settings-section"><h2>Connected calendars</h2><p className="muted">Default targets receive new events. Availability checks use busy windows only and never reveal event details to another user. Disabling sync also disables writes and availability for that calendar.</p>{calendars.map((calendar) => <article className="setting-row" key={calendar.id}><CalendarDays /><div className="setting-main"><strong>{calendar.name}</strong><small>{calendar.isPrimary ? `Primary ${calendar.provider} calendar` : `${calendar.provider} calendar`}</small><label><input type="checkbox" checked={calendar.isWriteDefault} disabled={!online || !calendar.syncEnabled || !calendar.writable || busy !== null} onChange={(event) => toggleCalendarPreference(calendar, 'is_write_default', event.target.checked)} /> Default write target</label><label><input type="checkbox" checked={calendar.useForAvailability} disabled={!online || !calendar.syncEnabled || busy !== null} onChange={(event) => toggleCalendarPreference(calendar, 'use_for_availability', event.target.checked)} /> Check availability</label></div><label className="switch" title="Show events in ScholarCal"><input type="checkbox" checked={calendar.syncEnabled} disabled={!online || busy === `calendar-${calendar.externalId}`} onChange={() => toggleCalendar(calendar)} /><span /></label></article>)}</section> : null}

    <CalendarFeedsSection online={online} />
    {user ? <AiPermissionSection key={user.id} userId={user.id} online={online} /> : null}
    <section className="settings-section"><h2>Help &amp; Legal</h2><button className="setting-row setting-button" onClick={() => openPublicPage('/contact')}><CircleHelp /><div className="setting-main"><strong>Contact support</strong><small>Get help with ScholarCal or report a problem</small></div><ExternalLink /></button><button className="setting-row setting-button" onClick={() => openPublicPage('/privacy')}><ShieldCheck /><div className="setting-main"><strong>Privacy policy</strong><small>How ScholarCal handles your data</small></div><ExternalLink /></button><button className="setting-row setting-button" onClick={() => openPublicPage('/terms')}><FileText /><div className="setting-main"><strong>Terms of use</strong><small>ScholarCal service and subscription terms</small></div><ExternalLink /></button><p className="muted"><small>ScholarCal™ and the ScholarCal logo are our trademarks.</small></p></section>
    <section className="settings-section"><h2>Account</h2><button className="setting-row setting-button" onClick={() => void signOut()}><LogOut /><div className="setting-main"><strong>Sign out</strong><small>Remove this session from the device</small></div></button><button className="setting-row setting-button danger-text" onClick={() => setDeleteOpen(true)}><ShieldAlert /><div className="setting-main"><strong>Delete account</strong><small>Permanently delete your ScholarCal data</small></div></button></section>
    {sharingCalendar ? <CalendarSharingSheet calendar={sharingCalendar} onClose={() => setSharingCalendar(null)} /> : null}
    {deleteOpen ? <ModalSheet onClose={() => setDeleteOpen(false)}><h2>Delete your account?</h2><p className="muted">This permanently deletes your calendar data, tasks, integrations, and account. This cannot be undone.</p><div className="notice"><ShieldAlert /> Deleting ScholarCal does not cancel an App Store subscription. If you subscribed through Apple, cancel it with Manage above first.</div><label>Type DELETE to confirm<input value={deleteText} autoCapitalize="characters" onChange={(e) => setDeleteText(e.target.value)} /></label><div className="sheet-actions"><button className="button secondary" onClick={() => setDeleteOpen(false)}>Cancel</button><button className="button danger grow" disabled={deleteText !== 'DELETE' || busy === 'delete-account'} onClick={() => void deleteAccount()}>{busy === 'delete-account' ? 'Deleting…' : 'Delete permanently'}</button></div></ModalSheet> : null}
  </div>
}
