'use client'

import { useState, type ReactNode } from 'react'
import { CanvasFeedRefresh, refreshWebFeed } from '@/lib/integrations/CanvasFeedRefresh'
import { isCanvasFeed, type CanvasFeedSummary } from '@/lib/integrations/canvasFeedLinks'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CheckCircle2, Loader2, Rss } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'
import type { FeedProvider } from '@/lib/integrations/icalSubscriptions'

/**
 * One "paste your calendar feed URL" card, for any service that publishes ICS.
 *
 * Several integrations are the same integration: the server has a single
 * subscription endpoint that fetches, parses, and syncs any feed, so what
 * actually differs between Canvas and TimeTree is a label, a placeholder, and
 * where the user finds the URL. Those are data, so they live in the registry
 * below and adding a provider is a new entry rather than another copy of this
 * form. The per-card state stays inside the card so the parent doesn't grow a
 * set of `<provider>IcalUrl` / `Submitting` / `Error` fields per service.
 */

export type SubscriptionSummary = CanvasFeedSummary

export type IcsFeedProviderCard = {
  /** Matches the `provider_hint` the server derives from the URL. */
  id: FeedProvider
  /** Stored as the subscription's name, and used in the success toast. */
  name: string
  title: string
  description: string
  placeholder: string
  instructions: ReactNode
  /** Copy shown once the feed is syncing. */
  connectedNote: string
  iconClassName: string
  /** Recognises an already-saved subscription as belonging to this provider. */
  matches: (sub: SubscriptionSummary) => boolean
}

export const ICS_FEED_PROVIDERS: IcsFeedProviderCard[] = [
  {
    id: 'canvas',
    name: 'Canvas',
    title: 'Canvas iCal Feed',
    description: 'Paste your Canvas calendar feed link to import events',
    placeholder: 'https://yourschool.instructure.com/feeds/calendars/...',
    connectedNote: 'Your Canvas iCal feed is connected and syncing automatically.',
    iconClassName: 'bg-orange-50 dark:bg-orange-950 text-orange-600 dark:text-orange-400',
    instructions: (
      <>
        In Canvas, go to <span className="font-medium">Calendar</span> &rarr; click{' '}
        <span className="font-medium">Calendar Feed</span> at the bottom &rarr; copy the URL.
      </>
    ),
    matches: isCanvasFeed,
  },
  {
    id: 'timetree',
    name: 'TimeTree',
    title: 'TimeTree',
    description: 'Import a shared TimeTree calendar as a read-only feed',
    placeholder: 'https://timetreeapp.com/ical/...',
    // Said plainly because it is a real limitation, not a setup step: TimeTree
    // publishes no public write API, so this direction is the only one there is.
    connectedNote:
      'Your TimeTree calendar is syncing into ScholarCal. This is one-way — events you add in ScholarCal will not appear in TimeTree.',
    iconClassName: 'bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400',
    instructions: (
      <>
        In TimeTree, open the calendar &rarr; <span className="font-medium">Settings</span> &rarr;{' '}
        <span className="font-medium">Calendar Sync (iCal)</span> &rarr; copy the URL. TimeTree
        events are imported read-only.
      </>
    ),
    matches: (sub) => sub.name === 'TimeTree' || sub.feed_url.includes('timetree'),
  },
]

/**
 * Subscribe to an ICS feed. Shared by this card and the intro's Canvas step so
 * both hit the same endpoint with the same error handling.
 */
export async function subscribeToIcsFeed(url: string, name: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/calendar/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ url, name }),
    })
    const data = await res.json().catch(() => ({}))
    return res.ok ? { ok: true } : { ok: false, error: data.error ?? 'Failed to subscribe to feed' }
  } catch {
    return { ok: false, error: 'Network error' }
  }
}

export function IcsFeedCard({
  provider,
  subscriptions,
  onConnected,
}: {
  provider: IcsFeedProviderCard
  subscriptions: SubscriptionSummary[]
  /** Called after this card subscribes a feed. */
  onConnected?: () => void
}) {
  const links = provider.id === 'canvas' ? subscriptions.filter(isCanvasFeed) : []
  const [connected, setConnected] = useState(() => subscriptions.some(provider.matches))
  const [url, setUrl] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async () => {
    const trimmed = url.trim()
    if (!trimmed) return
    setSubmitting(true)
    setError(null)
    const result = await subscribeToIcsFeed(trimmed, provider.name)
    setSubmitting(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setConnected(true)
    onConnected?.()
    setUrl('')
    toast({
      title: `${provider.name} connected`,
      description: `Your ${provider.name} calendar feed has been added and will sync automatically.`,
    })
  }

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className={`h-9 w-9 rounded-md flex items-center justify-center ${provider.iconClassName}`}>
            <Rss className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-medium">{provider.title}</p>
            <p className="text-xs text-muted-foreground">{provider.description}</p>
          </div>
        </div>

        {connected && !links.length && (
          <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Syncing
          </span>
        )}
      </div>

      {links.length ? links.map(feed => (
        <div key={feed.id} className="pl-12">
          <p className="text-xs">{feed.name || 'Canvas'} {feed.enabled === false && '(paused)'}</p>
          <CanvasFeedRefresh feed={feed} refresh={async (path, body) => {
            await refreshWebFeed(path, body)
            onConnected?.()
          }} />
        </div>
      )) : connected ? (
        <p className="text-xs text-muted-foreground pl-12">{provider.connectedNote}</p>
      ) : (
        <div className="pl-12 space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor={`${provider.id}IcalUrl`}>
              {provider.name} feed URL
            </label>
            <Input
              id={`${provider.id}IcalUrl`}
              placeholder={provider.placeholder}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="h-8 text-sm font-mono"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">{provider.instructions}</p>
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <Button size="sm" className="h-8" disabled={submitting || !url.trim()} onClick={connect}>
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
            Connect Feed
          </Button>
        </div>
      )}
    </div>
  )
}
