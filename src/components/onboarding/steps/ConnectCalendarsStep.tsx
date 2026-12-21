'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { CalendarPlus, CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isCanvasFeed } from '@/lib/onboarding/gettingStarted'
import { scheduleSourcesConnected, SCHEDULE_OAUTH_PROVIDERS } from '@/lib/onboarding/walkthrough/connectLinks'
import { WalkthroughCard, type ScreenStepProps } from '../WalkthroughCard'
import { CanvasConnectInline } from '../parts/CanvasConnectInline'

type Connection = { provider: string; status: string; capabilities?: { mailSend?: boolean } | null }

/**
 * Screen 2, "Bring your schedule in": Google, Outlook and Canvas on one card.
 * Continue is enabled once any one is connected; Skip moves on without. For a
 * timetable that lives in a photo or PDF, "Upload a photo or PDF instead"
 * opens the dashboard's upload panel and pauses the intro until it imports.
 *
 * Google and Outlook leave the site for OAuth and come back to /dashboard,
 * where the stored bookmark resumes this screen with a check mark.
 */
export function ConnectCalendarsStep({ nav, onUploadInstead }: ScreenStepProps) {
  const [connections, setConnections] = useState<Connection[] | null>(null)
  const [canvasFeed, setCanvasFeed] = useState(false)
  const [canvasOpen, setCanvasOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      fetch('/api/integrations/status', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/calendar/subscriptions', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([status, subs]) => {
      if (cancelled) return
      setConnections(status?.connections ?? [])
      setCanvasFeed((subs?.subscriptions ?? []).some(isCanvasFeed))
    })
    return () => { cancelled = true }
  }, [])

  const loading = connections === null
  const connected = scheduleSourcesConnected(connections ?? [], canvasFeed)
  const anyConnected = connected.google || connected.microsoft || connected.canvas
  const googleNeedsMail = connected.google
    && !(connections ?? []).some((c) => c.provider === 'google' && c.capabilities?.mailSend === true)

  const status = (done: boolean, action: ReactNode) =>
    done ? (
      <span className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
        <CheckCircle2 className="h-3.5 w-3.5" /> Connected
      </span>
    ) : action

  return (
    <WalkthroughCard
      nav={nav}
      icon={<CalendarPlus className="h-5 w-5" />}
      title="Bring your schedule in"
      subtitle="Connect what you already use so I can plan around your real week."
      primaryDisabled={!anyConnected}
      skippable
    >
      {loading ? (
        // Same footprint as the loaded rows, so buttons don't jump under the cursor.
        <div className="flex h-[148px] items-center justify-center rounded-lg border text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Checking what&apos;s connected…
        </div>
      ) : (
        <div className="divide-y rounded-lg border">
          {SCHEDULE_OAUTH_PROVIDERS.map((provider) => {
            const done = connected[provider.id]
            return (
              <div key={provider.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="text-sm font-medium">{provider.label}</span>
                {provider.id === 'google' && done && googleNeedsMail ? (
                  <Button size="sm" variant="outline" className="h-7" onClick={() => { window.location.href = provider.href }}>
                    Allow Gmail follow-ups
                  </Button>
                ) : status(done, (
                  <Button size="sm" variant="outline" className="h-7" onClick={() => { window.location.href = provider.href }}>
                    Connect
                  </Button>
                ))}
              </div>
            )
          })}
          <div className="px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">Canvas</span>
              {status(connected.canvas, (
                <Button size="sm" variant="outline" className="h-7" onClick={() => setCanvasOpen((open) => !open)}>
                  {canvasOpen ? 'Close' : 'Connect'}
                </Button>
              ))}
            </div>
            {canvasOpen && !connected.canvas ? (
              <div className="mt-2.5">
                <CanvasConnectInline onConnected={() => { setCanvasFeed(true); setCanvasOpen(false) }} />
              </div>
            ) : null}
          </div>
        </div>
      )}
      {onUploadInstead ? (
        <button
          type="button"
          className="mt-3 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={onUploadInstead}
        >
          Upload a photo or PDF instead
        </button>
      ) : null}
    </WalkthroughCard>
  )
}
