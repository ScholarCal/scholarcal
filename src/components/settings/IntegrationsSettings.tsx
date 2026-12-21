'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Loader2, ExternalLink, CheckCircle2, AlertCircle, Unplug, ChevronDown, ChevronUp } from 'lucide-react'
import { MicrosoftConnectionCard } from '@/components/integrations/MicrosoftConnectionCard'
import {
  ICS_FEED_PROVIDERS,
  IcsFeedCard,
  type SubscriptionSummary,
} from '@/components/integrations/IcsFeedCard'
import { canvasDomainFromFeedUrl } from '@/lib/integrations/canvasFeedLinks'
import { toast } from '@/components/ui/use-toast'
import { ConnectedCalendarPreferences } from './ConnectedCalendarPreferences'
import { EmailTasksMenu } from '@/components/email/EmailTasksMenu'
import {
  needsAttention,
  integrationConnectionActionLabel,
  type IntegrationConnectionStatus,
} from '@/lib/integrations/connectionStatus'

type ConnectionInfo = {
  provider: string
  status: IntegrationConnectionStatus
  lastSyncAt: string | null
  email: string | null
  /** Canvas only: the school host we already hold, so reconnecting does not ask again. */
  canvasDomain?: string | null
  /** Google/Microsoft: which mail permissions the stored grant includes. */
  capabilities?: { mailSend: boolean; mailRead: boolean } | null
}

const GOOGLE_MAIL_GRANT_URL = '/api/integrations/google/connect?scope=mail,inbox&return_to=%2Fsettings%3Ftab%3Dintegrations'
const GOOGLE_RECONNECT_URL = '/api/integrations/google/connect?return_to=%2Fsettings%3Ftab%3Dintegrations'

export function IntegrationsSettings() {
  const [connections, setConnections] = useState<ConnectionInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [googleAgentConnectUrl, setGoogleAgentConnectUrl] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState<string | null>(null)
  const [canvasFormOpen, setCanvasFormOpen] = useState(false)
  const [canvasDomain, setCanvasDomain] = useState('')
  const [canvasToken, setCanvasToken] = useState('')
  const [canvasSubmitting, setCanvasSubmitting] = useState(false)
  const [canvasError, setCanvasError] = useState<string | null>(null)

  // Existing ICS subscriptions, so each feed card can tell whether it is already
  // connected. Loaded once here rather than per card to keep it to one request.
  const [subscriptions, setSubscriptions] = useState<SubscriptionSummary[]>([])

  const [caldavFormOpen, setCaldavFormOpen] = useState(false)
  const [caldavServerUrl, setCaldavServerUrl] = useState('')
  const [caldavUsername, setCaldavUsername] = useState('')
  const [caldavPassword, setCaldavPassword] = useState('')
  const [caldavDisplayName, setCaldavDisplayName] = useState('')
  const [caldavSubmitting, setCaldavSubmitting] = useState(false)
  const [caldavError, setCaldavError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [intRes, subsRes] = await Promise.all([
          fetch('/api/integrations/status', { credentials: 'include' }),
          fetch('/api/calendar/subscriptions', { credentials: 'include' }),
        ])
        if (cancelled) return
        if (intRes.ok) {
          const body = await intRes.json()
          if (!cancelled) {
            setConnections(body.connections ?? [])
            setGoogleAgentConnectUrl(body.googleAgentConnectUrl ?? null)
          }
        }
        if (subsRes.ok) {
          const body = await subsRes.json()
          if (!cancelled) setSubscriptions(body.subscriptions ?? [])
        }
      } catch {
        // silent
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get('google_agent')
    if (result === 'account_mismatch') {
      toast({
        title: 'Google accounts could not be matched',
        description: 'Refresh your Google permissions, then grant Ask ScholarCal access with the same account.',
        variant: 'destructive',
      })
    }
  }, [])

  const googleConn = connections.find((c) => c.provider === 'google')
  const canvasConn = connections.find((c) => c.provider === 'canvas')
  const caldavConn = connections.find((c) => c.provider === 'caldav')
  const zoomConn = connections.find((c) => c.provider === 'zoom')
  const canvasFeed = subscriptions.find((subscription) => canvasDomainFromFeedUrl(subscription.feed_url))
  /**
   * Reconnecting Canvas grants the assignments permission; it has nothing to do
   * with the calendar feed, which keeps syncing untouched. The school host comes
   * from the stored connection, or from the feed they already pasted, so the
   * only thing left to do is paste a token.
   */
  const knownCanvasDomain = canvasConn?.canvasDomain ?? canvasDomainFromFeedUrl(canvasFeed?.feed_url) ?? ''

  // Prefill the domain once it is known, without clobbering typing in progress.
  useEffect(() => {
    if (knownCanvasDomain && !canvasDomain) setCanvasDomain(knownCanvasDomain)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knownCanvasDomain])

  const calendlyConn = connections.find((c) => c.provider === 'calendly')

  const handleDisconnect = async (provider: string) => {
    setDisconnecting(provider)
    try {
      const res = await fetch('/api/integrations/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ provider }),
      })
      if (res.ok) {
        setConnections((prev) => prev.filter((c) => c.provider !== provider))
      } else if (provider === 'google') {
        toast({ title: 'Google could not be disconnected', description: 'Please try again.', variant: 'destructive' })
      }
    } catch {
      // silent
    } finally {
      setDisconnecting(null)
    }
  }

  const handleCanvasConnect = async () => {
    setCanvasSubmitting(true)
    setCanvasError(null)
    try {
      const res = await fetch('/api/integrations/canvas/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ canvas_domain: canvasDomain, canvas_access_token: canvasToken }),
      })
      const data = await res.json()
      if (!res.ok) {
        setCanvasError(data.error || data.details?.fieldErrors?.canvas_domain?.[0] || data.details?.fieldErrors?.canvas_access_token?.[0] || 'Failed to connect')
        return
      }
      const refreshed = await fetch('/api/integrations/status', { credentials: 'include' })
      if (refreshed.ok) setConnections((await refreshed.json()).connections ?? [])
      if (data.syncStatus === 'partial') {
        toast({ title: 'Canvas connected', description: 'Some course data could not be refreshed. Sync will retry automatically.' })
      }
      setCanvasFormOpen(false)
      setCanvasDomain('')
      setCanvasToken('')
    } catch {
      setCanvasError('Network error')
    } finally {
      setCanvasSubmitting(false)
    }
  }

  const handleCalDavConnect = async () => {
    setCaldavSubmitting(true)
    setCaldavError(null)
    try {
      const res = await fetch('/api/integrations/caldav/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          server_url: caldavServerUrl,
          username: caldavUsername,
          password: caldavPassword,
          display_name: caldavDisplayName || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setCaldavError(data.error || data.detail || 'Failed to connect')
        return
      }
      setConnections((prev) => [
        ...prev.filter((c) => c.provider !== 'caldav'),
        { provider: 'caldav', status: 'active', lastSyncAt: new Date().toISOString(), email: caldavUsername },
      ])
      setCaldavFormOpen(false)
      setCaldavServerUrl('')
      setCaldavUsername('')
      setCaldavPassword('')
      setCaldavDisplayName('')
      toast({ title: 'CalDAV connected', description: 'Your CalDAV calendars will sync automatically.' })
      window.location.reload()
    } catch {
      setCaldavError('Network error')
    } finally {
      setCaldavSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
        <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading integrations...
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Google Calendar */}
      <div className="rounded-lg border p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-md bg-blue-50 dark:bg-blue-950 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
                <rect x="3" y="3" width="18" height="18" rx="2" stroke="#1A73E8" strokeWidth="2" />
                <path d="M3 9h18" stroke="#1A73E8" strokeWidth="2" />
                <path d="M9 3v6" stroke="#1A73E8" strokeWidth="2" />
                <path d="M15 3v6" stroke="#1A73E8" strokeWidth="2" />
              </svg>
            </div>
            <div>
              <p className="text-sm font-medium">Google Calendar</p>
              <p className="text-xs text-muted-foreground">
                Sync events from your Google Calendar
              </p>
            </div>
          </div>

          {googleConn?.status === 'active' ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Connected
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="text-xs h-7 text-muted-foreground"
                disabled={disconnecting === 'google'}
                onClick={() => handleDisconnect('google')}
              >
                {disconnecting === 'google' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Unplug className="h-3 w-3" />
                )}
              </Button>
            </div>
          ) : googleConn?.status === 'expired' ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3.5 w-3.5" />
                Expired
              </span>
              <Button
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={() => { window.location.href = GOOGLE_RECONNECT_URL }}
              >
                Reconnect
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              className="h-8 gap-1.5"
              onClick={() => { window.location.href = GOOGLE_RECONNECT_URL }}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Connect
            </Button>
          )}
        </div>

        {googleConn?.status === 'active' && googleConn.email && (
          <p className="text-xs text-muted-foreground pl-12">
            {googleConn.email}
          </p>
        )}
        {googleConn?.status === 'active' && (
          <div className="pl-12 flex flex-wrap items-center gap-2 text-xs" data-testid="google-mail-permission">
            {googleConn.capabilities?.mailSend ? (
              <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Gmail sending enabled (meeting follow-ups, agent mail)
              </span>
            ) : (
              <>
                <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Gmail sending not granted — meeting follow-ups can&apos;t be sent
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => { window.location.href = GOOGLE_MAIL_GRANT_URL }}
                >
                  Grant Gmail access
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-muted-foreground"
              onClick={() => { window.location.href = GOOGLE_RECONNECT_URL }}
            >
              Refresh permissions
            </Button>
          </div>
        )}
        {googleConn?.status === 'active' && googleAgentConnectUrl && (
          <div className="pl-12">
            <Button asChild size="sm" variant="outline">
              <a href={googleAgentConnectUrl}>Grant Google access for Ask ScholarCal</a>
            </Button>
          </div>
        )}
        {googleConn?.lastSyncAt && (
          <p className="text-xs text-muted-foreground pl-12">
            Last synced {new Date(googleConn.lastSyncAt).toLocaleString()}
          </p>
        )}
      </div>

      <MicrosoftConnectionCard />

      {/* CalDAV */}
      <div className="rounded-lg border p-4 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
              <span className="text-xs font-semibold">DAV</span>
            </div>
            <div>
              <p className="text-sm font-medium">CalDAV</p>
              <p className="text-xs text-muted-foreground">Sync Apple/iCloud or any CalDAV server</p>
            </div>
          </div>
          {caldavConn?.status === 'active' ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Connected
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="text-xs h-7 text-muted-foreground"
                disabled={disconnecting === 'caldav'}
                onClick={() => handleDisconnect('caldav')}
              >
                {disconnecting === 'caldav' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Unplug className="h-3 w-3" />}
              </Button>
            </div>
          ) : caldavConn?.status === 'expired' ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3.5 w-3.5" />
                Expired
              </span>
              <Button size="sm" className="h-7 text-xs gap-1" onClick={() => setCaldavFormOpen(true)}>
                Reconnect
              </Button>
            </div>
          ) : (
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setCaldavFormOpen((open) => !open)}>
              <ExternalLink className="h-3.5 w-3.5" />
              Connect
            </Button>
          )}
        </div>

        {caldavConn?.status === 'active' && caldavConn.email && (
          <p className="text-xs text-muted-foreground pl-12">
            {caldavConn.email}
          </p>
        )}
        {caldavConn?.lastSyncAt && (
          <p className="text-xs text-muted-foreground pl-12">
            Last synced {new Date(caldavConn.lastSyncAt).toLocaleString()}
          </p>
        )}

        {caldavFormOpen && caldavConn?.status !== 'active' && (
          <div className="space-y-2 rounded-md border p-3">
            <Input placeholder="https://caldav.example.com" value={caldavServerUrl} onChange={(e) => setCaldavServerUrl(e.target.value)} />
            <Input placeholder="Username / email" value={caldavUsername} onChange={(e) => setCaldavUsername(e.target.value)} />
            <Input placeholder="App password / token" type="password" value={caldavPassword} onChange={(e) => setCaldavPassword(e.target.value)} />
            <Input placeholder="Display name (optional)" value={caldavDisplayName} onChange={(e) => setCaldavDisplayName(e.target.value)} />
            {caldavError ? <p className="text-xs text-destructive">{caldavError}</p> : null}
            <div className="flex gap-2">
              <Button size="sm" onClick={handleCalDavConnect} disabled={caldavSubmitting}>
                {caldavSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : null}
                Connect CalDAV
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCaldavFormOpen(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>

      {/* Zoom meeting-bot authorization */}
      <div className="rounded-lg border p-4 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-md bg-blue-50 dark:bg-blue-950 flex items-center justify-center font-bold text-[#2D8CFF]">Z</div>
            <div>
              <p className="text-sm font-medium">Zoom</p>
              <p className="text-xs text-muted-foreground">Authorize ScholarCal's meeting assistant and Zoom API access</p>
            </div>
          </div>
          {zoomConn?.status === 'active' ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> Connected
              </span>
              <Button variant="ghost" size="sm" className="h-7 text-muted-foreground"
                disabled={disconnecting === 'zoom'} onClick={() => handleDisconnect('zoom')}>
                {disconnecting === 'zoom' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Unplug className="h-3 w-3" />}
              </Button>
            </div>
          ) : (
            <Button size="sm" className="h-8 gap-1.5"
              onClick={() => { window.location.href = '/api/integrations/zoom/oauth/start' }}>
              <ExternalLink className="h-3.5 w-3.5" /> {integrationConnectionActionLabel(zoomConn?.status)}
            </Button>
          )}
        </div>
        {zoomConn?.email && <p className="text-xs text-muted-foreground pl-12">{zoomConn.email}</p>}
        <p className="text-xs text-muted-foreground pl-12">
          For external-account Zoom meetings, the assistant uses a just-in-time OBF token and can join only after the authorizing user is present. RTMS can be configured for persistent media capture.
        </p>
      </div>

      {/* Calendly — availability only. ScholarCal reads busy times so it never
          proposes a slot already sold. The reverse direction has no API behind
          it (Calendly cannot be written to), so the conflict-check note below is
          load-bearing rather than decorative. */}
      <div className="rounded-lg border p-3 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#006BFF]/10 text-[#006BFF] font-semibold text-sm">
              Cal
            </div>
            <div>
              <p className="text-sm font-medium">Calendly</p>
              <p className="text-xs text-muted-foreground">
                Keep ScholarCal from booking over times you&apos;ve already sold
              </p>
            </div>
          </div>
          {calendlyConn?.status === 'active' ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> Connected
              </span>
              <Button variant="ghost" size="sm" className="h-7 text-muted-foreground"
                disabled={disconnecting === 'calendly'} onClick={() => handleDisconnect('calendly')}>
                {disconnecting === 'calendly' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Unplug className="h-3 w-3" />}
              </Button>
            </div>
          ) : (
            <Button size="sm" className="h-8 gap-1.5"
              onClick={() => { window.location.href = '/api/integrations/calendly/connect' }}>
              <ExternalLink className="h-3.5 w-3.5" /> {integrationConnectionActionLabel(calendlyConn?.status)}
            </Button>
          )}
        </div>
        {calendlyConn?.status === 'active' && (
          <p className="text-xs text-muted-foreground pl-12">
            ScholarCal now reads your Calendly busy times. For the other direction, enable the
            calendar ScholarCal writes to under <strong>Check for conflicts</strong> in Calendly —
            that&apos;s what stops Calendly offering time ScholarCal has already booked. Calendly
            ignores events marked Free.
          </p>
        )}
      </div>

      <ConnectedCalendarPreferences />

      {/* Canvas LMS (API token) */}
      <div className="rounded-lg border p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-md bg-red-50 dark:bg-red-950 flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
                <rect x="3" y="4" width="18" height="16" rx="2" stroke="#E13F29" strokeWidth="2" />
                <path d="M7 8h4" stroke="#E13F29" strokeWidth="2" strokeLinecap="round" />
                <path d="M7 12h10" stroke="#E13F29" strokeWidth="2" strokeLinecap="round" />
                <path d="M7 16h7" stroke="#E13F29" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </div>
            <div>
              <p className="text-sm font-medium">Canvas LMS</p>
              <p className="text-xs text-muted-foreground">
                Optional API access for assignments and course events. Calendar links work without a token.
              </p>
            </div>
          </div>

          {canvasConn?.status === 'active' ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Connected
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="text-xs h-7 text-muted-foreground"
                disabled={disconnecting === 'canvas'}
                onClick={() => handleDisconnect('canvas')}
              >
                {disconnecting === 'canvas' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Unplug className="h-3 w-3" />
                )}
              </Button>
            </div>
          ) : canvasConn && !(canvasFeed && canvasConn.status === 'revoked') ? (
            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3.5 w-3.5" />
                Reconnect required
              </span>
              <Button
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={() => setCanvasFormOpen((p) => !p)}
              >
                {canvasFormOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                Reconnect Canvas
              </Button>
            </div>
          ) : (
            <Button
              size="sm"
              className="h-8 gap-1.5"
              onClick={() => setCanvasFormOpen((p) => !p)}
            >
              {canvasFormOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
              Connect
            </Button>
          )}
        </div>

        {canvasConn?.status === 'active' && needsAttention(canvasConn.status, canvasConn.lastSyncAt) && (
          <div className="flex items-center gap-2 text-xs text-amber-600">
            Sync overdue or pending
            <Button size="sm" onClick={() => setCanvasFormOpen(open => !open)}>Reconnect Canvas</Button>
          </div>
        )}
        {canvasConn?.status === 'active' && canvasConn.email && (
          <p className="text-xs text-muted-foreground pl-12">
            {canvasConn.email}
          </p>
        )}
        {canvasConn?.lastSyncAt && (
          <p className="text-xs text-muted-foreground pl-12">
            Last synced {new Date(canvasConn.lastSyncAt).toLocaleString()}
          </p>
        )}

        {canvasFormOpen && (
          <div className="pl-12 space-y-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="canvasDomain">Canvas domain</label>
              <Input
                id="canvasDomain"
                placeholder="yourschool.instructure.com"
                value={canvasDomain}
                onChange={(e) => setCanvasDomain(e.target.value)}
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="canvasToken">Access token</label>
              <Input
                id="canvasToken"
                type="password"
                placeholder="Paste your Canvas access token"
                value={canvasToken}
                onChange={(e) => setCanvasToken(e.target.value)}
                className="h-8 text-sm"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              In Canvas, go to <span className="font-medium">Account</span> &rarr; <span className="font-medium">Settings</span> &rarr; <span className="font-medium">New Access Token</span>.
            </p>
            {canvasFeed && (
              <p className="text-[11px] text-muted-foreground">
                Your Canvas calendar feed keeps syncing either way — you will not need to paste that link again.
                Connecting here adds assignment details the feed does not carry.
              </p>
            )}
            {canvasError && (
              <p className="text-xs text-red-600 dark:text-red-400">{canvasError}</p>
            )}
            <Button
              size="sm"
              className="h-8"
              disabled={canvasSubmitting || !canvasDomain.trim() || !canvasToken.trim()}
              onClick={handleCanvasConnect}
            >
              {canvasSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
              Connect Canvas
            </Button>
          </div>
        )}

        {!canvasConn && !canvasFeed && !canvasFormOpen && (
          <p className="text-xs text-muted-foreground pl-12">
            Click Connect above to add your Canvas access token.
          </p>
        )}
      </div>

      {/* Feed-based calendars — one card per ICS provider, from the registry. */}
      {!loading && ICS_FEED_PROVIDERS.map((provider) => (
        <IcsFeedCard key={provider.id} provider={provider} subscriptions={subscriptions} onConnected={() => {
          void fetch('/api/calendar/subscriptions', { credentials: 'include' })
            .then(response => response.ok ? response.json() : null)
            .then(body => { if (body?.subscriptions) setSubscriptions(body.subscriptions) })
            .catch(() => undefined)
        }} />
      ))}

      {/* Inbox (beta): renders only for inbox-beta users (SEC-009, MAIL-016). */}
      <EmailTasksMenu />
    </div>
  )
}
