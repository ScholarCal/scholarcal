'use client'

import { useState, useEffect } from 'react'
import { CanvasFeedRefresh, refreshWebFeed } from '@/lib/integrations/CanvasFeedRefresh'
import { isCanvasFeed } from '@/lib/integrations/canvasFeedLinks'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Copy, Check, RefreshCw, Loader2, Upload } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'
import { buildCalendarFeedUrl, resolveAppOrigin } from '@/lib/calendar/feedUrl'

export function CalendarFeedSettings() {
  const [feedToken, setFeedToken] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [regenerating, setRegenerating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [importing, setImporting] = useState(false)
  const [subscriptionUrl, setSubscriptionUrl] = useState('')
  const [submittingSubscription, setSubmittingSubscription] = useState(false)
  const [subscriptions, setSubscriptions] = useState<Array<{ id: string; name: string | null; feed_url: string; enabled: boolean; last_synced_at: string | null; last_error: string | null }>>([])

  useEffect(() => {
    async function loadToken() {
      try {
        const [settingsRes, subsRes] = await Promise.all([
          fetch('/api/settings', { credentials: 'include' }),
          fetch('/api/calendar/subscriptions', { credentials: 'include' }),
        ])

        if (settingsRes.ok) {
          const body = await settingsRes.json()
          setFeedToken(body.settings?.feed_token ?? null)
        }

        if (subsRes.ok) {
          const body = await subsRes.json()
          setSubscriptions(body.subscriptions ?? [])
        }
      } catch {
        // silent
      } finally {
        setLoading(false)
      }
    }
    loadToken()
  }, [])

  const feedUrl = buildCalendarFeedUrl(feedToken, resolveAppOrigin())

  const handleCopy = async () => {
    if (!feedUrl) return
    try {
      await navigator.clipboard.writeText(feedUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
      toast({ title: 'Copied', description: 'Feed URL copied to clipboard.' })
    } catch {
      toast({ title: 'Error', description: 'Could not copy to clipboard.', variant: 'destructive' })
    }
  }

  const handleRegenerate = async () => {
    setRegenerating(true)
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ feed_token: crypto.randomUUID() }),
      })
      if (!res.ok) throw new Error('Failed to regenerate token')
      const body = await res.json()
      setFeedToken(body.settings?.feed_token ?? null)
      toast({ title: 'Token regenerated', description: 'Your old feed URL will stop working.' })
    } catch (err) {
      toast({ title: 'Error', description: err instanceof Error ? err.message : 'Failed', variant: 'destructive' })
    } finally {
      setRegenerating(false)
    }
  }

  const handleAddSubscription = async () => {
    if (!subscriptionUrl.trim()) return
    setSubmittingSubscription(true)
    try {
      const res = await fetch('/api/calendar/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ url: subscriptionUrl.trim() }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? 'Failed to subscribe')

      const listRes = await fetch('/api/calendar/subscriptions', { credentials: 'include' })
      if (listRes.ok) {
        const listBody = await listRes.json()
        setSubscriptions(listBody.subscriptions ?? [])
      }

      setSubscriptionUrl('')
      toast({ title: 'Subscribed', description: 'Feed added and synced.' })
    } catch (err) {
      toast({ title: 'Subscription failed', description: err instanceof Error ? err.message : 'Error', variant: 'destructive' })
    } finally {
      setSubmittingSubscription(false)
    }
  }

  const handleSyncSubscription = async (id: string) => {
    try {
      const res = await fetch(`/api/calendar/subscriptions/${id}/sync`, {
        method: 'POST',
        credentials: 'include',
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? 'Sync failed')
      const listRes = await fetch('/api/calendar/subscriptions', { credentials: 'include' })
      if (listRes.ok) {
        const listBody = await listRes.json()
        setSubscriptions(listBody.subscriptions ?? [])
      }
      toast({ title: 'Synced', description: 'Subscription sync completed.' })
    } catch (err) {
      toast({ title: 'Sync failed', description: err instanceof Error ? err.message : 'Error', variant: 'destructive' })
    }
  }

  const handleDeleteSubscription = async (id: string) => {
    try {
      const res = await fetch(`/api/calendar/subscriptions/${id}`, { method: 'DELETE', credentials: 'include' })
      if (!res.ok) throw new Error('Delete failed')
      setSubscriptions((prev) => prev.filter((s) => s.id !== id))
    } catch {
      toast({ title: 'Delete failed', description: 'Could not remove subscription', variant: 'destructive' })
    }
  }

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImporting(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/calendar/import', {
        method: 'POST',
        body: formData,
        credentials: 'include',
      })
      const body = await res.json()
      if (res.ok) {
        toast({
          title: 'Import complete',
          description: `${body.imported} events imported${body.failed > 0 ? `, ${body.failed} failed` : ''}.`,
        })
      } else {
        throw new Error(body.error ?? 'Import failed')
      }
    } catch (err) {
      toast({ title: 'Import failed', description: err instanceof Error ? err.message : 'Error', variant: 'destructive' })
    } finally {
      setImporting(false)
      e.target.value = ''
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">iCal Feed URL</CardTitle>
          <CardDescription>
            Subscribe to your ScholarCal from Apple Calendar, Google Calendar, or any app that supports iCal feeds.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <div className="flex items-center text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading...
            </div>
          ) : feedUrl ? (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Feed URL</Label>
                <div className="flex gap-2">
                  <Input
                    value={feedUrl}
                    readOnly
                    className="font-mono text-xs"
                    onClick={(e) => (e.target as HTMLInputElement).select()}
                  />
                  <Button variant="outline" size="icon" onClick={handleCopy} className="shrink-0">
                    {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleRegenerate}
                disabled={regenerating}
                className="gap-1.5 text-xs"
              >
                {regenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                Regenerate token
              </Button>
              <p className="text-[11px] text-muted-foreground">
                Regenerating will invalidate the old URL. Anyone using the old link will need the new one.
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Feed token not available. Save your settings first to generate one.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Inbound iCal Subscriptions (iCloud/Canvas/etc)</CardTitle>
          <CardDescription>
            Paste a public .ics URL to keep external calendars synced automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input
              placeholder="Paste your Canvas iCal feed URL (or any .ics URL)"
              value={subscriptionUrl}
              onChange={(e) => setSubscriptionUrl(e.target.value)}
            />
            <Button size="sm" onClick={handleAddSubscription} disabled={submittingSubscription || !subscriptionUrl.trim()}>
              {submittingSubscription ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Add'}
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Canvas: Go to Calendar → Calendar Feed → copy the URL. iCloud, Google, or any .ics link works too.
          </p>

          <div className="space-y-2">
            {subscriptions.length === 0 ? (
              <p className="text-xs text-muted-foreground">No inbound subscriptions yet.</p>
            ) : (
              subscriptions.map((sub) => (
                <div key={sub.id} className="rounded-md border p-2 text-xs">
                  <p className="font-medium truncate">{sub.name || (isCanvasFeed(sub) ? 'Canvas' : sub.feed_url)}</p>
                  {isCanvasFeed(sub) ? <CanvasFeedRefresh feed={sub} refresh={refreshWebFeed} />
                    : <p className="text-muted-foreground truncate">{sub.feed_url}</p>}
                  <div className="mt-2 flex gap-2">
                    {!isCanvasFeed(sub) && <Button size="sm" variant="outline" onClick={() => handleSyncSubscription(sub.id)}>Sync now</Button>}
                    <Button size="sm" variant="ghost" onClick={() => handleDeleteSubscription(sub.id)}>Remove</Button>
                  </div>
                  {!isCanvasFeed(sub) && sub.last_error && <p className="mt-1 text-red-500">{sub.last_error}</p>}
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Import Events</CardTitle>
          <CardDescription>
            Upload an .ics file to import events into your calendar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-3">
            <label htmlFor="ics-upload" className="cursor-pointer">
              <Button variant="outline" size="sm" className="gap-1.5 pointer-events-none" disabled={importing}>
                {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                Choose .ics file
              </Button>
            </label>
            <input
              id="ics-upload"
              type="file"
              accept=".ics,text/calendar"
              className="sr-only"
              onChange={handleImport}
              disabled={importing}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
