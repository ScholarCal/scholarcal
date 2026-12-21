'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2, ChevronDown, Circle, Compass, Loader2, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePushNotifications } from '@/hooks/usePushNotifications'
import { cn } from '@/lib/utils'
import {
  CHECKLIST_DISMISSED_MARK,
  CHECKLIST_RELOAD_EVENTS,
  INVITE_SHARED_MARK,
  canStartFeatureTour,
  deriveGettingStarted,
  replayKeepingMarks,
  shouldShowChecklistCard,
  withProgressMark,
  type GettingStartedItemId,
} from '@/lib/onboarding/gettingStarted'
import {
  FEATURE_TOUR_START_EVENT,
  GETTING_STARTED_CHANGED_EVENT,
  OPEN_SCHEDULE_UPLOAD_EVENT,
  dispatchWalkthroughEvent,
} from '@/lib/onboarding/walkthrough/events'
import { detectWalkthroughEnvironment } from '@/lib/onboarding/walkthrough/WalkthroughStep'
import { WALKTHROUGH_STEPS } from '@/lib/onboarding/walkthrough/steps'
import { CanvasConnectInline } from './parts/CanvasConnectInline'
import { BirthdayFields, birthdayInputState } from './parts/BirthdayFields'
import { AgentScheduleUpload } from '@/components/schedule/ScheduleReview'
import { FeedLinkPanel } from './parts/FeedLinkPanel'
import { InviteLinkPanel } from './parts/InviteLinkPanel'

const getJson = (url: string) =>
  fetch(url, { credentials: 'include' }).then((res) => (res.ok ? res.json() : null)).catch(() => null)

function patchSettings(body: Record<string, unknown>): Promise<boolean> {
  return fetch('/api/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  }).then((res) => res.ok).catch(() => false)
}

type Sources = {
  settings: Record<string, unknown> | null
  connections: Array<{ provider: string; status: string }>
  subscriptions: Array<{ name: string | null; feed_url: string }>
  scheduleUploads: number
}

/** Reads everything the checklist ticks from. Only existing data, no new columns. */
function useGettingStarted() {
  const push = usePushNotifications()
  const [sources, setSources] = useState<Sources | null>(null)

  const load = useCallback(async () => {
    const [settingsBody, status, subs, uploads] = await Promise.all([
      getJson('/api/settings'),
      getJson('/api/integrations/status'),
      getJson('/api/calendar/subscriptions'),
      getJson('/api/schedules/upload'),
    ])
    setSources({
      settings: (settingsBody?.settings ?? settingsBody ?? null) as Record<string, unknown> | null,
      connections: status?.connections ?? [],
      subscriptions: subs?.subscriptions ?? [],
      scheduleUploads: Array.isArray(uploads?.images) ? uploads.images.length : 0,
    })
  }, [])

  useEffect(() => {
    void load()
    const reload = () => void load()
    for (const event of CHECKLIST_RELOAD_EVENTS) window.addEventListener(event, reload)
    return () => { for (const event of CHECKLIST_RELOAD_EVENTS) window.removeEventListener(event, reload) }
  }, [load])

  const env = detectWalkthroughEnvironment()
  const notificationsAvailable = env.notificationsSupported && !env.isNative
  const settings = sources?.settings ?? null
  const items = sources
    ? deriveGettingStarted({
        connections: sources.connections,
        subscriptions: sources.subscriptions,
        scheduleUploads: sources.scheduleUploads,
        settings: settings as { birthday?: string | null; feed_token?: string | null; walkthrough_progress?: unknown } | null,
        notifications: notificationsAvailable ? { granted: push.permission === 'granted' && push.subscribed } : null,
      })
    : null

  const mark = useCallback(async (id: string) => {
    const next = withProgressMark(settings?.walkthrough_progress ?? null, id)
    setSources((current) => (current ? { ...current, settings: { ...(current.settings ?? {}), walkthrough_progress: next } } : current))
    await patchSettings({ walkthrough_progress: next })
  }, [settings])

  return { items, progress: settings?.walkthrough_progress ?? null, settings, reload: load, mark, push }
}

function BirthdayInline({ initial, onSaved }: { initial: Record<string, unknown> | null; onSaved: () => void }) {
  const [birthday, setBirthday] = useState(typeof initial?.birthday === 'string' ? initial.birthday : '')
  const [share, setShare] = useState(initial?.share_birthday_with_contacts !== false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const state = birthdayInputState(birthday)
  const save = async () => {
    setSaving(true)
    setError(null)
    const ok = await patchSettings({ birthday, share_birthday_with_contacts: share })
    setSaving(false)
    if (ok) onSaved()
    else setError('Could not save your birthday. Try again in a moment.')
  }
  return (
    <div className="space-y-2">
      <BirthdayFields id="checklist-birthday" birthday={birthday} share={share} onBirthday={setBirthday} onShare={setShare} />
      <Button size="sm" className="h-7" disabled={state !== 'valid' || saving} onClick={() => void save()}>
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save'}
      </Button>
      {state === 'invalid' ? <p className="text-xs text-amber-600 dark:text-amber-400">Use a real date in the past.</p> : null}
      {error ? <p className="text-xs text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  )
}

/** Inline panels: the item expands in place rather than sending people elsewhere. */
const EXPANDS: ReadonlySet<GettingStartedItemId> = new Set(['agent-schedule', 'connect-canvas', 'birthday', 'feed-url', 'invite-friends'])

const ACTION_LABEL: Record<GettingStartedItemId, string> = {
  'upload-schedule': 'Upload',
  'agent-schedule': 'Choose file',
  'connect-canvas': 'Connect',
  birthday: 'Add',
  notifications: 'Turn on',
  'feed-url': 'Get link',
  'invite-friends': 'Get link',
}

/**
 * Getting started (ONB-009): the optional setup the 4-screen intro left out,
 * as a checklist that ticks itself off. Full list in Settings → General; a
 * compact, dismissible card on the dashboard.
 */
export function GettingStartedChecklist({ variant = 'settings', introActive = false, besideSidebar = false }: {
  variant?: 'settings' | 'card'
  /** Card only: the intro is on screen, so stay out of its way. */
  introActive?: boolean
  /** Card only: the desktop sidebar (260px) is open, so sit to its right instead of over it. */
  besideSidebar?: boolean
}) {
  const { items, progress, settings, reload, mark, push } = useGettingStarted()
  const [open, setOpen] = useState<GettingStartedItemId | null>(null)
  const [cardExpanded, setCardExpanded] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  if (!items) {
    if (variant === 'card') return null
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </p>
    )
  }

  const doneCount = items.filter((item) => item.done).length
  if (variant === 'card' && (dismissed || !shouldShowChecklistCard(items, progress, introActive))) return null

  const changed = () => {
    dispatchWalkthroughEvent(GETTING_STARTED_CHANGED_EVENT)
    void reload()
  }

  const act = async (id: GettingStartedItemId) => {
    if (EXPANDS.has(id)) {
      setOpen((current) => (current === id ? null : id))
      return
    }
    if (id === 'upload-schedule') dispatchWalkthroughEvent(OPEN_SCHEDULE_UPLOAD_EVENT)
    if (id === 'notifications' && (await push.enable())) changed()
  }

  const panel = (id: GettingStartedItemId): ReactNode => {
    switch (id) {
      case 'agent-schedule':
        return <AgentScheduleUpload />
      case 'connect-canvas':
        return <CanvasConnectInline onConnected={() => { setOpen(null); changed() }} />
      case 'birthday':
        return <BirthdayInline initial={settings} onSaved={() => { setOpen(null); changed() }} />
      case 'feed-url':
        return <FeedLinkPanel onReady={() => void reload()} />
      case 'invite-friends':
        return <InviteLinkPanel onShared={() => void mark(INVITE_SHARED_MARK)} />
      default:
        return null
    }
  }

  const list = (
    <ul className="divide-y">
      {items.map((item) => (
        <li key={item.id} className="py-2">
          <div className="flex items-center gap-2.5">
            {item.done
              ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600 dark:text-green-400" aria-label="Done" />
              : <Circle className="h-4 w-4 shrink-0 text-muted-foreground/60" aria-label="Not done" />}
            <span className={cn('flex-1 text-sm', item.done && 'text-muted-foreground line-through decoration-muted-foreground/40')}>
              {item.label}
            </span>
            {(!item.done || item.id === 'feed-url' || item.id === 'invite-friends') ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => void act(item.id)}
                disabled={item.id === 'notifications' && push.permission === 'denied'}
                title={item.id === 'notifications' && push.permission === 'denied'
                  ? 'Notifications are blocked for this site in your browser settings.'
                  : undefined}
              >
                {open === item.id ? 'Close' : item.done ? 'Show' : ACTION_LABEL[item.id]}
              </Button>
            ) : null}
          </div>
          {open === item.id ? <div className="mt-2 pl-6">{panel(item.id)}</div> : null}
        </li>
      ))}
    </ul>
  )

  const tourButton = !canStartFeatureTour(settings as Parameters<typeof canStartFeatureTour>[0]) ? null : (
    <Button size="sm" variant="outline" className="h-8" onClick={() => dispatchWalkthroughEvent(FEATURE_TOUR_START_EVENT)}>
      <Compass className="mr-1.5 h-3.5 w-3.5" /> Take the feature tour
    </Button>
  )

  if (variant === 'card') {
    return (
      <div
        className={cn(
          'fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] left-4 right-4 z-40 rounded-xl border bg-background/95 shadow-lg backdrop-blur sm:right-auto sm:w-80 md:bottom-4',
          besideSidebar && 'md:left-[276px]',
        )}
        role="region"
        aria-label="Getting started"
      >
        <div className="flex items-center gap-2 px-3 py-2.5">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            onClick={() => setCardExpanded((value) => !value)}
            aria-expanded={cardExpanded}
          >
            <span className="text-sm font-medium">Getting started</span>
            <span className="text-xs text-muted-foreground">{doneCount} of {items.length}</span>
            <ChevronDown className={cn('ml-auto h-4 w-4 text-muted-foreground transition-transform', cardExpanded && 'rotate-180')} />
          </button>
          <button
            type="button"
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Dismiss Getting started"
            title="Hide. It stays in Settings → General."
            onClick={() => { setDismissed(true); void mark(CHECKLIST_DISMISSED_MARK) }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="mx-3 mb-2.5 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(doneCount / items.length) * 100}%` }} />
        </div>
        {cardExpanded ? (
          <div className="max-h-[50dvh] overflow-y-auto border-t px-3 pb-3">
            {list}
            <div className="pt-1">{tourButton}</div>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div>
      <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
        <span>{doneCount} of {items.length} done</span>
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full rounded-full bg-primary" style={{ width: `${(doneCount / items.length) * 100}%` }} />
        </div>
      </div>
      {list}
      <div className="mt-3 flex flex-wrap gap-2">
        {tourButton}
        <Button
          size="sm"
          variant="ghost"
          className="h-8 text-muted-foreground"
          onClick={async () => {
            // Stored, not a URL flag, so the replay survives reloads and OAuth
            // redirects the same way a first run does.
            await patchSettings({ walkthrough_progress: replayKeepingMarks(progress, WALKTHROUGH_STEPS[0].id) })
            // A full load so the app shell mounts the intro fresh.
            window.location.assign('/dashboard')
          }}
        >
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Replay intro
        </Button>
      </div>
    </div>
  )
}
