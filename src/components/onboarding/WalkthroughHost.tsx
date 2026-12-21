'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CURRENT_WELCOME_GUIDE_VERSION, isWalkthroughDue } from '@/lib/onboarding/welcomeGuide'
import { FEATURE_TOUR_STEPS, LEGACY_STEP_MAP, WALKTHROUGH_STEPS } from '@/lib/onboarding/walkthrough/steps'
import { WalkthroughProgress } from '@/lib/onboarding/walkthrough/WalkthroughProgress'
import { scheduleUploadAction } from '@/lib/onboarding/gettingStarted'
import { announceNavigationOpen } from '@/lib/layout/navigationEvents'
import { detectWalkthroughEnvironment } from '@/lib/onboarding/walkthrough/WalkthroughStep'
import { fetchInboxBetaFlag } from '@/components/email/inboxBetaFlag'
import {
  AGENT_GREETING,
  FEATURE_TOUR_START_EVENT,
  GETTING_STARTED_CHANGED_EVENT,
  OPEN_SCHEDULE_UPLOAD_EVENT,
  SCHEDULE_IMPORTED_EVENT,
  WALKTHROUGH_GREETING_EVENT,
  WALKTHROUGH_REVEAL_EVENT,
  dispatchWalkthroughEvent,
} from '@/lib/onboarding/walkthrough/events'
import { SpotlightController } from './SpotlightController'
import type { ScreenStepProps, WalkthroughNav } from './WalkthroughCard'
import { AgentGreetingStep } from './steps/AgentGreetingStep'
import { ConnectCalendarsStep } from './steps/ConnectCalendarsStep'
import { NotificationsStep } from './steps/NotificationsStep'
import { GettingStartedChecklist } from './GettingStartedChecklist'

/** Screen step id → the component that renders it. Adding a screen is one entry. */
const SCREEN_COMPONENTS: Record<string, ComponentType<ScreenStepProps>> = {
  'agent-greeting': AgentGreetingStep,
  'connect-calendars': ConnectCalendarsStep,
  notifications: NotificationsStep,
}

function patchSettings(body: Record<string, unknown>): Promise<boolean> {
  return fetch('/api/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  }).then((res) => res.ok).catch(() => false)
}

/** Which sequence is running: the 4-screen intro, or the optional feature tour. */
type Mode = 'intro' | 'tour'

/**
 * Runs the first-run intro, the feature tour, and the dashboard's Getting
 * started card across the whole app.
 *
 * Mounted in the app shell, not a page, because the tour walks between pages
 * (dashboard → meetings → contacts → notes) and must survive each navigation.
 * It owns the progress value and nothing else: screens render themselves,
 * spotlights go through `SpotlightController`.
 *
 * Only the intro is stored. The tour is in memory: it records nothing and can
 * be run again from Settings → General at any time.
 */
export function WalkthroughHost({ onRevealSidebar, sidebarReady, desktopSidebarOpen = false }: {
  onRevealSidebar: () => void
  sidebarReady: boolean
  /** Lets the dashboard's Getting started card sit beside the open sidebar, not over it. */
  desktopSidebarOpen?: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [mode, setMode] = useState<Mode>('intro')
  const [progress, setProgress] = useState<WalkthroughProgress | null>(null)
  // "Upload a photo or PDF instead": the intro card steps aside for the upload
  // panel and comes back when a schedule imports (or the person returns).
  const [uploadPaused, setUploadPaused] = useState(false)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const spotlight = useMemo(() => new SpotlightController(), [])
  // Progress writes are chained so a slow earlier PATCH cannot land after a
  // later one and rewind the bookmark.
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve())

  const persist = useCallback((next: WalkthroughProgress) => {
    const snapshot = next.toJSON()
    writeQueue.current = writeQueue.current.then(async () => {
      if (next.isFinished) {
        // The version write is what stops the intro reappearing, so it goes on
        // its own: if the progress column is missing in some environment, that
        // must not take the version write down with it.
        const now = new Date().toISOString()
        await patchSettings({
          welcome_guide_version: CURRENT_WELCOME_GUIDE_VERSION,
          onboarding_completed_at: now,
          tour_completed_at: now,
        })
      }
      await patchSettings({ walkthrough_progress: snapshot })
      if (next.isFinished) dispatchWalkthroughEvent(GETTING_STARTED_CHANGED_EVENT)
    })
  }, [])

  // Decide once per mount whether the intro is due.
  useEffect(() => {
    let cancelled = false
    const env = detectWalkthroughEnvironment()

    fetch('/api/settings', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled || !body) return
        const settings = body.settings ?? body
        if (isWalkthroughDue(settings)) {
          const resumed = WalkthroughProgress.resume(settings.walkthrough_progress, WALKTHROUGH_STEPS, env, LEGACY_STEP_MAP)
          setMode('intro')
          setProgress(resumed)
          // A bookmark from the old intro that was already past everything the
          // new one covers resumes as finished: record that, don't show it.
          if (resumed.isFinished) persist(resumed)
        }
      })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setSettingsLoaded(true) })

    return () => { cancelled = true }
  }, [persist])

  const transition = useCallback((next: WalkthroughProgress) => {
    setProgress(next)
    if (mode === 'intro') persist(next)
  }, [mode, persist])

  const current = progress?.current ?? null
  const active = Boolean(progress && !progress.isFinished)
  const introActive = active && mode === 'intro'

  // The feature tour, from the Getting started checklist. Gated stops (email
  // tasks for inbox-beta users, videos behind their flag) are decided here.
  useEffect(() => {
    const start = async () => {
      if (introActive) return
      const inboxBeta = await fetchInboxBetaFlag()
      const env = { ...detectWalkthroughEnvironment(), inboxBeta }
      setMode('tour')
      setProgress(WalkthroughProgress.start(FEATURE_TOUR_STEPS, env))
    }
    const onStart = () => void start()
    window.addEventListener(FEATURE_TOUR_START_EVENT, onStart)
    return () => window.removeEventListener(FEATURE_TOUR_START_EVENT, onStart)
  }, [introActive])

  // Open the schedule upload panel (checklist item, or the intro's "instead" link).
  const [uploadRequested, setUploadRequested] = useState(false)
  const openScheduleUpload = useCallback(() => setUploadRequested(true), [])
  const action = scheduleUploadAction(pathname, uploadRequested, sidebarReady)
  useEffect(() => {
    if (action === 'navigate') router.push('/dashboard')
    if (action === 'open-sidebar') onRevealSidebar()
    if (action === 'focus-upload') {
      announceNavigationOpen()
      dispatchWalkthroughEvent(WALKTHROUGH_REVEAL_EVENT, { panel: 'schedule-uploads' })
      setUploadRequested(false)
    }
  }, [action, router, onRevealSidebar])

  useEffect(() => {
    const onOpen = () => openScheduleUpload()
    window.addEventListener(OPEN_SCHEDULE_UPLOAD_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_SCHEDULE_UPLOAD_EVENT, onOpen)
  }, [openScheduleUpload])

  // The agent's greeting sits in the chat panel for as long as the intro runs.
  useEffect(() => {
    dispatchWalkthroughEvent(WALKTHROUGH_GREETING_EVENT, { message: introActive ? AGENT_GREETING : null })
    // Re-sent on each step as well: the chat panel may mount after the first send.
  }, [introActive, pathname, current?.id])

  const nav = useMemo<WalkthroughNav | null>(() => {
    if (!progress || !current) return null
    const { index, total } = progress.position
    return {
      index,
      total,
      canGoBack: progress.canGoBack,
      isLast: index === total - 1,
      complete: () => transition(progress.complete()),
      skip: () => transition(progress.skip()),
      back: () => transition(progress.back()),
      skipAll: () => transition(progress.skipAll()),
    }
  }, [progress, current, transition])

  // While the schedule screen is paused for an upload, an import completes it.
  useEffect(() => {
    if (!uploadPaused || current?.id !== 'connect-calendars' || !nav) return
    const onImported = () => {
      setUploadPaused(false)
      nav.complete()
    }
    window.addEventListener(SCHEDULE_IMPORTED_EVENT, onImported)
    return () => window.removeEventListener(SCHEDULE_IMPORTED_EVENT, onImported)
  }, [uploadPaused, current?.id, nav])

  // Spotlight steps: go to the page, then highlight.
  useEffect(() => {
    if (!current || current.kind !== 'spotlight' || !nav) return
    if (pathname !== current.route) {
      router.push(current.route)
      return
    }
    // Open whatever panel the anchors sit in, or there is nothing to highlight.
    // Sections live in the sidebar, so opening one opens the sidebar too.
    const panels = new Set(current.anchors.map((anchor) => anchor.container).filter(Boolean))
    if (panels.has('sidebar') || panels.has('schedule-uploads') || panels.has('chat-history')) onRevealSidebar()
    for (const panel of panels) {
      if (panel !== 'sidebar') dispatchWalkthroughEvent(WALKTHROUGH_REVEAL_EVENT, { panel })
    }

    void spotlight.run(current.anchors, {
      onFinish: nav.complete,
      onBack: nav.back,
      onSkip: nav.skip,
      onSkipAll: nav.skipAll,
      progressLabel: mode === 'tour' ? `Tour ${nav.index + 1} of ${nav.total}` : `Step ${nav.index + 1} of ${nav.total}`,
      exitLabel: mode === 'tour' ? 'End tour' : 'Exit intro',
      canGoBack: nav.canGoBack,
      isLastStep: nav.isLast,
      requiresAction: Boolean(current.completesOn),
    })
    return () => spotlight.destroy()
    // Re-run only when the step or page changes, not on every progress identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, pathname, mode])

  // Steps that ask the person to do something complete when they do it.
  useEffect(() => {
    if (!current || current.kind !== 'spotlight' || pathname !== current.route || !nav) return
    const { onStart, completesOn } = current
    const start = onStart
      ? window.setTimeout(() => dispatchWalkthroughEvent(onStart.event, onStart.detail), 400)
      : undefined
    const onDone = () => {
      spotlight.destroy()
      nav.complete()
    }
    if (completesOn) window.addEventListener(completesOn, onDone)
    return () => {
      if (start !== undefined) window.clearTimeout(start)
      if (completesOn) window.removeEventListener(completesOn, onDone)
    }
  }, [current, pathname, nav, spotlight])

  useEffect(() => () => spotlight.destroy(), [spotlight])

  // Nothing running: the dashboard gets the compact Getting started card.
  if (!active) {
    if (!settingsLoaded || pathname !== '/dashboard') return null
    return <GettingStartedChecklist variant="card" introActive={false} besideSidebar={desktopSidebarOpen} />
  }

  if (!current || !nav || current.kind !== 'screen') return null

  if (uploadPaused && current.id === 'connect-calendars') {
    return (
      <div
        className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-3 rounded-xl border bg-background px-4 py-3 shadow-xl md:bottom-6"
        role="status"
      >
        <Upload className="h-4 w-4 shrink-0 text-primary" />
        <p className="flex-1 text-sm">Upload your schedule in the sidebar. The intro continues once it imports.</p>
        <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => setUploadPaused(false)}>
          Back to intro
        </Button>
      </div>
    )
  }

  const Screen = SCREEN_COMPONENTS[current.id]
  if (!Screen) return null
  return (
    <Screen
      key={current.id}
      nav={nav}
      onUploadInstead={current.id === 'connect-calendars'
        ? () => { setUploadPaused(true); openScheduleUpload() }
        : undefined}
    />
  )
}
