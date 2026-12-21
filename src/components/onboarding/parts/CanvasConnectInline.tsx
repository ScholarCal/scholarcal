'use client'

import { useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { subscribeToIcsFeed } from '@/components/integrations/IcsFeedCard'
import { canvasCalendarPageUrl, checkCanvasFeedLink } from '@/lib/integrations/canvasFeedLinks'

const FEED_LINK_HINTS = {
  empty: null,
  not_a_url: 'That doesn’t look like a link. Copy the whole address from Calendar Feed.',
  calendar_page: 'That’s the calendar page’s own address. Click Calendar Feed on that page and copy the link it shows instead.',
} as const

/**
 * Canvas through its calendar feed, in two lines: open the school's Canvas
 * calendar (Calendar Feed is in its right-hand column), then paste the link.
 * Shared by the intro's schedule screen and the Getting started checklist.
 */
export function CanvasConnectInline({ onConnected }: { onConnected: () => void }) {
  const [school, setSchool] = useState('')
  const [feedLink, setFeedLink] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const calendarPage = canvasCalendarPageUrl(school)
  const linkCheck = checkCanvasFeedLink(feedLink)
  const hint = linkCheck.ok ? null : FEED_LINK_HINTS[linkCheck.reason]

  const openCanvas = () => {
    if (!calendarPage) return
    window.open(calendarPage, '_blank', 'noopener,noreferrer')
  }

  const connect = async () => {
    if (!linkCheck.ok) return
    setSubmitting(true)
    setError(null)
    const result = await subscribeToIcsFeed(linkCheck.url, 'Canvas')
    setSubmitting(false)
    if (result.ok) onConnected()
    else setError(result.error)
  }

  return (
    <div className="space-y-2 text-xs">
      <div className="flex gap-2">
        <Input
          aria-label="Your school's Canvas address"
          value={school}
          placeholder="Your Canvas address, e.g. canvas.fau.edu"
          onChange={(event) => setSchool(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') openCanvas() }}
          className="h-8 text-xs"
        />
        <Button size="sm" variant="outline" className="h-8 shrink-0" disabled={!calendarPage} onClick={openCanvas}>
          Open <ExternalLink className="ml-1 h-3 w-3" />
        </Button>
      </div>
      <p className="text-muted-foreground">
        On that page, click <span className="font-medium text-foreground">Calendar Feed</span> (right-hand column) and copy the link.
      </p>
      <div className="flex gap-2">
        <Input
          aria-label="Canvas calendar feed link"
          value={feedLink}
          placeholder="Paste the Calendar Feed link"
          onChange={(event) => { setFeedLink(event.target.value); setError(null) }}
          onKeyDown={(event) => { if (event.key === 'Enter') void connect() }}
          className="h-8 font-mono text-xs"
        />
        <Button size="sm" className="h-8 shrink-0" disabled={!linkCheck.ok || submitting} onClick={() => void connect()}>
          {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Connect'}
        </Button>
      </div>
      {hint ? <p className="text-amber-600 dark:text-amber-400">{hint}</p> : null}
      {error ? <p className="text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  )
}
