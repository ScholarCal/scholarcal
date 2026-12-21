'use client'

import { useEffect, useState } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { buildCalendarFeedUrl, resolveAppOrigin } from '@/lib/calendar/feedUrl'

/**
 * Where to paste the link in each calendar app. Apple is first because an
 * iPhone is where most people want their schedule, and iCloud is the one
 * that syncs it there.
 */
const SYNC_GUIDES = [
  {
    title: 'iCloud / Apple Calendar on iPhone',
    steps: [
      'Copy the link above.',
      'Open Settings → Apps → Calendar → Calendar Accounts → Add Account.',
      'Choose Other → Add Subscribed Calendar, paste the link, and tap Next.',
      'Set the account to iCloud so it syncs to all your Apple devices, then Save.',
    ],
  },
  {
    title: 'Apple Calendar on Mac',
    steps: [
      'Copy the link above.',
      'In Calendar, choose File → New Calendar Subscription, paste the link, and click Subscribe.',
      'Set Location to iCloud so it also appears on your iPhone and iPad, then click OK.',
    ],
  },
  {
    title: 'Google Calendar',
    steps: [
      'Copy the link above.',
      'On calendar.google.com, click + next to Other calendars → From URL.',
      'Paste the link and click Add calendar.',
    ],
  },
] as const

/**
 * The outbound iCal feed: ScholarCal in Apple Calendar, Google Calendar, or
 * anything else that subscribes to a URL. Older accounts may have no token yet,
 * so one is created here rather than sending them to Settings to "save first".
 * Was an intro step; now opened from the Getting started checklist.
 */
export function FeedLinkPanel({ onReady }: { onReady?: () => void }) {
  const [feedUrl, setFeedUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch('/api/settings', { credentials: 'include' })
        let token: string | null = res.ok ? (await res.json()).settings?.feed_token ?? null : null
        if (!token) {
          const created = await fetch('/api/settings', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ feed_token: crypto.randomUUID() }),
          })
          token = created.ok ? (await created.json()).settings?.feed_token ?? null : null
        }
        if (!cancelled) {
          setFeedUrl(buildCalendarFeedUrl(token, resolveAppOrigin()))
          if (token) onReady?.()
        }
      } catch {
        // Shown as unavailable below. The step can still be skipped.
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
    // Load once per open; onReady is a notification, not an input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const copy = async () => {
    if (!feedUrl) return
    try {
      await navigator.clipboard.writeText(feedUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked: the field is selectable as a fallback.
    }
  }

  return (
    <div className="text-sm">
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Getting your link…
        </p>
      ) : feedUrl ? (
        <>
          <div className="flex gap-2">
            <Input
              readOnly
              value={feedUrl}
              aria-label="Your ScholarCal feed URL"
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button variant="outline" size="icon" className="shrink-0" onClick={() => void copy()} aria-label="Copy feed URL">
              {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Anyone with this link can see your events. Keep it private. You can reset it in Settings → Calendar Feed.
          </p>

          <div className="mt-4 space-y-2">
            {SYNC_GUIDES.map((guide) => (
              <details key={guide.title} className="group rounded-lg border px-3 py-2 text-sm">
                <summary className="cursor-pointer list-none font-medium marker:hidden">
                  <span className="mr-1.5 inline-block transition-transform group-open:rotate-90">›</span>
                  {guide.title}
                </summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                  {guide.steps.map((step) => <li key={step}>{step}</li>)}
                </ol>
              </details>
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          We couldn&apos;t load your feed link right now. It&apos;s always in Settings → Calendar Feed.
        </p>
      )}
    </div>
  )
}
