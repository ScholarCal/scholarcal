import { ModalSheet } from './components/ModalSheet'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { SplashScreen } from '@capacitor/splash-screen'
import { AudioLines, Bot, CalendarDays, CheckSquare, ChevronRight, LoaderCircle, MoreHorizontal, NotebookPen, Settings, Users } from 'lucide-react'
import { useMobileAuth } from './AuthContext'
import type {
  AgentNotification,
  CalendarInvitationView,
  ContactRequestView,
  DeepLinkTarget,
  TabId,
} from './types'
import { NotificationCenter } from './components/NotificationCenter'
import { answerNotification } from '../../lib/requests/notificationInvitation'
import { ContractPrompt } from './components/ContractPrompt'
import { ApprovalPrompt } from './components/ApprovalPrompt'
import { AgentJobSheet } from './components/AgentJobSheet'
import { clearCountdown, registerLiveActivityTokens } from './lib/liveCountdown'
import { clearSharedNextEvent } from './lib/controlCenter'
import { initializeNative, reregisterPushOnLaunch, silenceSignedOutPhone } from './lib/native'
import { apiJson, API_ORIGIN, postJson } from './lib/api'
import { AccountBackgroundProvider } from '../../src/components/appearance/AccountBackground'
import { CalendarVisibilityBar } from './components/CalendarVisibilityBar'
import { SignIn } from './components/SignIn'
import { OnboardingScreen } from './screens/OnboardingScreen'
import { shouldShowOnboarding } from './lib/onboardingSteps'
import { forgetAiConsent, needsAiPermission, readAiConsent, restoreAiConsent, setAiConsent, type AiConsentSettings } from './lib/aiPermission'
import { AiPermissionScreen } from './screens/AiPermissionScreen'
import { CalendarScreen } from './screens/CalendarScreen'
import { TasksScreen } from './screens/TasksScreen'
import { AssistantScreen } from './screens/AssistantScreen'
import { MeetingsScreen } from './screens/MeetingsScreen'
import { ContactsScreen } from './screens/ContactsScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { useMeetingRecorder } from './hooks/useMeetingRecorder'
import { observeNativeSubscriptionUpdates, refreshNativeSubscriptions } from './lib/storekit'
import {
  ALL_TABS,
  PRIMARY_TABS,
  SECONDARY_TABS,
  activeBarButton,
  moreBadgeCount,
} from './lib/tabNavigation'
import { indicatorCenterPx, tabIndexAtPosition } from './lib/tabIndicator'
import {
  ScholarCalTabBar,
  applyTabBarSpace,
  buildNativeTabs,
  nativeSelectionFor,
  nativeTabBarAvailable,
  shouldConfigureNativeTabBar,
} from './lib/nativeTabBar'

const NotesScreen = lazy(() => import('./screens/NotesScreen').then((module) => ({ default: module.NotesScreen })))

const TAB_ICONS: Record<TabId, typeof CalendarDays> = {
  calendar: CalendarDays,
  tasks: CheckSquare,
  notes: NotebookPen,
  assistant: Bot,
  meetings: AudioLines,
  contacts: Users,
  settings: Settings,
}

/** Every tab that is still reachable, for restoring history state. */
const KNOWN_TAB_IDS = new Set<string>(ALL_TABS.map((destination) => destination.id))

export default function App() {
  const { user, loading, reconnecting } = useMobileAuth()
  const [tab, setTab] = useState<TabId>('calendar')
  const [target, setTarget] = useState<DeepLinkTarget | null>(null)
  const [alertDetail, setAlertDetail] = useState<DeepLinkTarget['push']>()
  const [agentJobId, setAgentJobId] = useState<string | null>(null)
  const [authError, setAuthError] = useState<string | undefined>()
  const [contactsBadge, setContactsBadge] = useState(0)
  const [calendarPickerOpen, setCalendarPickerOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [assistantPrefill, setAssistantPrefill] = useState<string | undefined>()
  // IOS-010: bumped by a compose link so the assistant remounts with the new
  // prefill and its composer focused, even when it was already open.
  const [composeNonce, setComposeNonce] = useState(0)
  const meetingRecorder = useMeetingRecorder()
  // null means "not read yet", which is deliberately distinct from "no intro
  // needed" — guessing either way would flash the intro or silently skip it.
  const [introSettings, setIntroSettings] = useState<
    ({ mobile_onboarding_version?: number | null; feed_token?: string | null } & AiConsentSettings) | null
  >(null)
  const [aiAnswered, setAiAnswered] = useState(false)
  const [introDone, setIntroDone] = useState(false)
  // Whether the real UITabBar is up. Until it is, the HTML bar renders — and
  // if the native one never comes up, the HTML bar simply stays.
  const [nativeBar, setNativeBar] = useState(false)
  /**
   * The tab currently on screen, readable from callbacks that outlive the
   * render that made them.
   *
   * The native bar's listener is registered once, so anything it closes over is
   * frozen at that moment. It closed over `tab`, which was 'calendar' at mount
   * — so from Notes, pressing Calendar took the "already on Calendar" branch
   * and opened the calendar picker instead of navigating.
   */
  const tabRef = useRef<TabId>('calendar')
  tabRef.current = tab

  /**
   * Whether the intro is on screen right now.
   *
   * The native bar used to wait on `introDone`, which is only set by finishing
   * the intro in this session. On every relaunch after that it stayed false —
   * the intro correctly did not show, and the bar was never configured either,
   * so the glass bar vanished after the first restart (IOS-012).
   */
  const showingOnboarding = !introDone && shouldShowOnboarding(introSettings)
  // IOS-028: asked before the intro, because the intro leads to AI features.
  const showingAiPermission = !aiAnswered && needsAiPermission(introSettings)
  const showingFullScreenStep = showingAiPermission || showingOnboarding
  const navRef = useRef<HTMLElement>(null)
  // Where the bubble sits while a thumb is down, which is not yet where the app
  // has navigated — the tab only changes when the finger lifts.
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null)
  // The raw thumb x while dragging. Tracking pixels rather than a tab index is
  // what stops the lens travelling in steps from one tab to the next.
  const [dragX, setDragX] = useState<number | null>(null)
  const [barGeometry, setBarGeometry] = useState({ left: 0, width: 0, count: 4 })
  const touchStartIndexRef = useRef<number | null>(null)
  // A slide navigates on lift, but iOS still fires a click on the button the
  // touch *started* on. Without this the bar would act twice — and More, which
  // toggles, would open and immediately close.
  const suppressClickRef = useRef(false)

  const refreshContactsBadge = useCallback(async () => {
    if (!user || !navigator.onLine) return
    try {
      const [agentResult, requestResult, invitationResult] = await Promise.all([
        apiJson<{ notifications: AgentNotification[] }>('/api/agent/messages'),
        apiJson<{ requests: ContactRequestView[] }>('/api/contacts/requests?direction=incoming'),
        apiJson<{ invitations: CalendarInvitationView[] }>('/api/calendar-invitations'),
      ])
      setContactsBadge(
        agentResult.notifications.filter((message) => message.status === 'pending').length
        + requestResult.requests.length
        + invitationResult.invitations.length,
      )
    } catch {
      // Keep the last known badge; opening Contacts exposes a retry affordance.
    }
  }, [user?.id])

  useEffect(() => {
    let cleanup: (() => void) | undefined
    void initializeNative((next) => {
      setAlertDetail(next.push)
      setAgentJobId(null)
      // DEV-041: a job's push opens its result over whatever is on screen.
      if (next.action === 'agent-job') { if (next.entityId) setAgentJobId(next.entityId); return }
      if (next.action === 'compose') {
        setAssistantPrefill(next.text)
        setComposeNonce((n) => n + 1)
      }
      if (next.tab === 'contacts') { setMoreOpen(false); setCalendarPickerOpen(false) }
      setTarget(next); setTab(next.tab)
      window.history.pushState({ tab: next.tab }, '')
    }, setAuthError)
      .then((remove) => { cleanup = remove })
      // The splash is hidden at the end of initializeNative, so a rejection
      // anywhere inside it left the app frozen on the splash with no timeout
      // and nothing to press. Failing to register a listener costs a deep link,
      // not the whole app.
      .catch((cause) => {
        console.warn('[mobile] native initialisation failed', cause)
        void SplashScreen.hide({ fadeOutDuration: 250 }).catch(() => undefined)
      })
    const onPop = (event: PopStateEvent) => {
      const next = event.state?.tab
      if (typeof next === 'string' && KNOWN_TAB_IDS.has(next)) setTab(next as TabId)
    }
    window.addEventListener('popstate', onPop)
    return () => { cleanup?.(); window.removeEventListener('popstate', onPop) }
  }, [])

  // Only native action callbacks can supply an answer. Wait through cold-start
  // auth, consume the tap once, and never replay it after an account change.
  const answeredTap = useRef<DeepLinkTarget['invitation']>(undefined)
  useEffect(() => {
    const tap = target?.invitation
    if (!target || !tap || tap === answeredTap.current || loading || tap.action === 'reschedule') return
    answeredTap.current = tap
    if (!user) return
    let active = true
    void answerNotification(apiJson, tap.invitation, tap.action).then(() => {
      if (!active) return
      setAlertDetail({ title: 'Response saved', body: tap.action === 'accept' ? 'You accepted.' : 'You declined.' })
      // Refresh the focused Contacts card after the write has completed.
      setTarget({ ...target, invitation: undefined })
      void refreshContactsBadge()
    }).catch(cause => {
      if (active) setAlertDetail({ title: 'Could not respond', body: cause instanceof Error ? cause.message : 'Try again.' })
    })
    return () => { active = false }
  }, [target, user?.id, loading, refreshContactsBadge])

  // NTF-010: once a user is signed in, silently refresh this device's push
  // token (no prompt; only when permission was already granted). Token
  // rotation, reinstalls and new phones otherwise never reach the server.
  useEffect(() => {
    if (!user) return
    reregisterPushOnLaunch()
  }, [user?.id])

  // NTF-026: a session can end without Sign out (revoked, expired, password
  // changed). `loading` stays true while a stored session waits for the network.
  useEffect(() => {
    if (loading || user) return
    void silenceSignedOutPhone()
  }, [loading, user?.id])

  // NTF-017: register the ActivityKit tokens behind the automatic countdown banner.
  useEffect(() => {
    if (!user || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
    let cleanup: (() => void) | undefined
    let active = true
    void registerLiveActivityTokens((path, body) => postJson(path, body)).then((stop) => {
      if (active) cleanup = stop
      else stop()
    }).catch(() => {})
    return () => { active = false; cleanup?.() }
  }, [user?.id])

  useEffect(() => {
    if (!user || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'ios') return
    let active = true
    let removeObserver: (() => Promise<void>) | undefined
    const announceUpdate = () => window.dispatchEvent(new CustomEvent('scholarcal:subscription-updated'))

    void refreshNativeSubscriptions()
      .then(announceUpdate)
      .catch((cause) => console.warn('[mobile/billing] App Store entitlement refresh failed', cause))
    void observeNativeSubscriptionUpdates(
      () => announceUpdate(),
      (cause) => console.warn('[mobile/billing] App Store transaction sync failed', cause),
    ).then((handle) => {
      if (!active) void handle.remove()
      else removeObserver = () => handle.remove()
    }).catch((cause) => console.warn('[mobile/billing] App Store observer failed', cause))

    return () => {
      active = false
      if (removeObserver) void removeObserver()
    }
  }, [user?.id])

  /**
   * Brings up the native bar and keeps it in step with the app.
   *
   * Deliberately gated on the intro being finished: the onboarding is a
   * full-screen flow with no tabs, and a bar floating over it would invite a
   * tap that goes nowhere.
   */
  useEffect(() => {
    if (!shouldConfigureNativeTabBar({
      signedIn: Boolean(user),
      introSettingsLoaded: introSettings !== null,
      showingOnboarding: showingFullScreenStep,
      platformSupported: nativeTabBarAvailable(),
    })) return
    let active = true
    let listener: { remove: () => void } | undefined

    void (async () => {
      try {
        const { height } = await ScholarCalTabBar.configure({
          tabs: buildNativeTabs(moreBadgeCount({ contacts: contactsBadge })),
          selectedId: nativeSelectionFor(tab) ?? undefined,
        })
        // The bar knows how tall it is; the stylesheet was only guessing, and
        // guessing low. Everything that clears the bar reads --tabbar-space.
        applyTabBarSpace(height)
        const handle = await ScholarCalTabBar.addListener('tabSelected', ({ id }) => {
          // The bar reports the press; what it means stays here. Read through
          // the ref, never a captured value — see tabRef above.
          const current = tabRef.current
          if (id === 'more') {
            setCalendarPickerOpen(false)
            setMoreOpen((open) => !open)
            return
          }
          const next = id as TabId
          if (next === 'calendar' && current === 'calendar') {
            setCalendarPickerOpen((open) => !open)
            return
          }
          setCalendarPickerOpen(false)
          setMoreOpen(false)
          setAssistantPrefill(undefined)
          setTab(next)
          setTarget(null)
          window.history.pushState({ tab: next }, '')
        })
        if (!active) { void handle.remove(); return }
        listener = handle
        setNativeBar(true)
      } catch {
        // A native bar that will not come up is not worth failing over: the
        // HTML bar is still rendered and still works.
        if (active) setNativeBar(false)
      }
    })()

    return () => {
      active = false
      listener?.remove()
    }
  }, [user?.id, introSettings === null, showingFullScreenStep])

  // Selection and badges follow the app rather than the bar owning them.
  useEffect(() => {
    if (!nativeBar) return
    void ScholarCalTabBar.setSelected({ id: nativeSelectionFor(tab) ?? '' }).catch(() => undefined)
  }, [nativeBar, tab])

  useEffect(() => {
    if (!nativeBar) return
    const count = moreBadgeCount({ contacts: contactsBadge })
    void ScholarCalTabBar.setBadge({
      id: 'more',
      ...(count > 0 ? { value: count > 99 ? '99+' : String(count) } : {}),
    }).catch(() => undefined)
  }, [nativeBar, contactsBadge])

  // The resting lens needs the bar's real geometry, which only exists after
  // layout — before that it would sit at zero, hard against the left edge.
  useEffect(() => {
    const measure = () => {
      const bar = navRef.current?.getBoundingClientRect()
      if (bar?.width) setBarGeometry((current) => ({ ...current, left: bar.left, width: bar.width }))
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('orientationchange', measure)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('orientationchange', measure)
    }
  }, [user])

  useEffect(() => {
    if (!user) {
      if (!loading) {
        clearCountdown()
        // IOS-010: the Control Center / Shortcuts snapshot is account data too.
        void clearSharedNextEvent()
      }
      setIntroSettings(null)
      setIntroDone(false)
      setAiAnswered(false)
      forgetAiConsent()
      return
    }
    let active = true
    restoreAiConsent(user.id)
    void apiJson<{ settings?: { mobile_onboarding_version?: number | null; feed_token?: string | null } & AiConsentSettings }>('/api/settings')
      .then((result) => {
        if (!active) return
        setAiConsent(user.id, readAiConsent(result.settings))
        setIntroSettings(result.settings ?? {})
      })
      // A settings read that fails must not trap someone in an intro they have
      // already done, so silence here means "carry on into the app".
      .catch(() => { if (active) setIntroDone(true) })
    return () => { active = false }
  }, [user?.id, loading])

  useEffect(() => {
    if (!user) {
      setContactsBadge(0)
      return
    }
    void refreshContactsBadge()
    const onFocus = () => {
      if (document.visibilityState === 'visible') void refreshContactsBadge()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refreshContactsBadge, user])

  // Tapping Calendar while already on Calendar opens the visibility picker
  // instead of re-navigating to where you already are. Any other tab closes it.
  const chooseTab = (next: TabId) => {
    if (next === 'calendar' && tab === 'calendar') {
      setCalendarPickerOpen((open) => !open)
      return
    }
    setCalendarPickerOpen(false)
    setMoreOpen(false)
    setAssistantPrefill(undefined)
    setTab(next); setTarget(null); window.history.pushState({ tab: next }, '')
  }
  const openSubscriptions = () => {
    const next: DeepLinkTarget = { tab: 'settings', entityId: 'subscriptions' }
    setTarget(next); setTab('settings'); window.history.pushState({ tab: 'settings' }, '')
  }

  const moreBadge = moreBadgeCount({ contacts: contactsBadge })

  // The bar's buttons in order, with More last, so a thumb position maps to a
  // destination without the markup and the geometry disagreeing.
  const barTabs: Array<TabId | 'more'> = [...PRIMARY_TABS.map((item) => item.id), 'more']
  const activeIndex = Math.max(0, barTabs.indexOf(activeBarButton(tab) ?? 'more'))
  // While a thumb is down the bubble follows it; otherwise it rests on the
  // current tab. This is what makes the bar feel like one moving object.
  // The lens's widest state (.bottom-tabs[data-dragging] .tab-indicator, 4.6rem
  // in styles.css). The clamp uses the widest rather than the resting size, so
  // the glass cannot overhang the bar's ends even while a thumb swells it.
  const LENS_WIDTH_PX = 4.6 * 16
  const indicatorCenter = indicatorCenterPx(
    { dragX, restIndex: activeIndex, lensWidth: LENS_WIDTH_PX },
    { ...barGeometry, count: barTabs.length },
  )

  const touchBarRef = useRef<{ left: number; width: number; count: number } | null>(null)
  const rafRef = useRef<number>(0)

  const trackThumb = (clientX: number) => {
    const geo = touchBarRef.current
    if (!geo) return null
    // The lens position is written straight to the DOM while a thumb is down,
    // rather than through React state. Setting state on every touchmove
    // re-renders the whole app — every screen, every list — for one CSS
    // variable, and that work is what the glass was lagging behind. React
    // still owns the resting position, so nothing here is load-bearing beyond
    // the drag itself.
    cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      const centre = indicatorCenterPx(
        { dragX: clientX, restIndex: activeIndex, lensWidth: LENS_WIDTH_PX },
        geo,
      )
      navRef.current?.style.setProperty('--lens-x', `${centre}px`)
    })
    return tabIndexAtPosition(clientX, geo)
  }

  /**
   * Hands the lens back to React once the finger lifts.
   *
   * The inline value is deliberately left in place rather than removed: React
   * writes the same custom property on its next render, so clearing it here
   * would drop the lens to the stylesheet default for a frame before that
   * render lands — a visible flick at the end of every drag.
   */
  const releaseThumb = () => {
    cancelAnimationFrame(rafRef.current)
  }
  const openBarTab = (index: number | null) => {
    if (index === null) return
    const destination = barTabs[index]
    if (destination === 'more') { setCalendarPickerOpen(false); setMoreOpen((open) => !open) }
    else chooseTab(destination)
  }

  if (loading) return <main className="loading-page"><div className="brand-orb"><LoaderCircle className="spin" /></div><span>{reconnecting ? 'Waiting for a connection to restore your sign-in…' : 'Opening ScholarCal…'}</span></main>
  if (!user) return <SignIn externalError={authError} />
  if (showingAiPermission) {
    return <AiPermissionScreen onAnswer={(consent) => { setAiConsent(user.id, consent); setAiAnswered(true) }} />
  }
  if (showingOnboarding) {
    return <OnboardingScreen
      feedToken={introSettings?.feed_token ?? null}
      onDone={() => setIntroDone(true)}
    />
  }

  return <AccountBackgroundProvider userId={user?.id} request={apiJson} assetOrigin={API_ORIGIN}><div className="mobile-shell scholarcal-shell">
    {/* The calendar owns the whole viewport and runs under the glass bar, so it
        must not also have the bar's height reserved beneath it — that reservation
        is what left a dead band below the grid. Every other screen keeps it. */}
    <main className={tab === 'calendar' ? 'tab-stage tab-stage-full' : 'tab-stage'}>
      {tab === 'calendar' ? <CalendarScreen notifications={<NotificationCenter onOpen={next => { setTarget(next); setTab(next.tab) }} />} assignedEvent={target?.assignedEvent} targetId={target?.tab === 'calendar' ? target.entityId : undefined} onAskAssistant={() => chooseTab('assistant')} agendaRequest={target?.tab === 'calendar' && target.action === 'agenda' ? target : undefined} /> : null}
      {tab === 'tasks' ? <TasksScreen targetId={target?.tab === 'tasks' ? target.entityId : undefined} /> : null}
      {tab === 'notes' ? <Suspense fallback={<div className="screen-content"><div className="empty-state"><LoaderCircle className="spin" /><p>Opening your notes…</p></div></div>}><NotesScreen targetId={target?.tab === 'notes' ? target.entityId : undefined} onOpenSubscriptions={openSubscriptions} /></Suspense> : null}
      {tab === 'assistant' ? <AssistantScreen key={composeNonce} onOpenSubscriptions={openSubscriptions} prefill={assistantPrefill} recorder={meetingRecorder} onClose={() => chooseTab('calendar')} focusComposer={target?.tab === 'assistant' && target.action === 'compose'} /> : null}
      {tab === 'meetings' ? <MeetingsScreen recorder={meetingRecorder} onOpenSubscriptions={openSubscriptions} recordRequest={target?.tab === 'meetings' && target.action === 'record' ? target : undefined} /> : null}
      {tab === 'contacts' ? <ContactsScreen target={target?.tab === 'contacts' ? target : undefined} onBadgeChange={setContactsBadge} /> : null}
      {tab === 'settings' ? <SettingsScreen notice={target?.tab === 'settings' ? target.notice : undefined} focusSubscriptions={target?.tab === 'settings' && target.entityId === 'subscriptions'} /> : null}
    </main>
    {calendarPickerOpen ? <CalendarVisibilityBar onClose={() => setCalendarPickerOpen(false)} /> : null}
    {/* DEV-037: an agent's question stays here until the owner answers it. */}
    <ApprovalPrompt />
    {user && <ContractPrompt key={user.id} user={user.id} />}
    {alertDetail && <ModalSheet labelledBy="push-title" onClose={() => setAlertDetail(undefined)}>
      <h2 id="push-title">{alertDetail.title}</h2>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{alertDetail.body}</p>
      <button className="button secondary" onClick={() => setAlertDetail(undefined)}>Close</button>
    </ModalSheet>}
    {agentJobId ? <AgentJobSheet id={agentJobId} onClose={() => setAgentJobId(null)} /> : null}
    {moreOpen ? <div className="more-backdrop" onClick={() => setMoreOpen(false)}>
      <div className="more-sheet" role="dialog" aria-label="More" onClick={(event) => event.stopPropagation()}>
        <span className="more-grabber" aria-hidden="true" />
        {SECONDARY_TABS.map(({ id, label, description }) => {
          const Icon = TAB_ICONS[id]
          const badge = id === 'contacts' ? contactsBadge : 0
          return <button key={id} type="button" className="more-row" onClick={() => chooseTab(id)}>
            <span className="more-row-icon"><Icon /></span>
            <span className="more-row-text">
              <strong>{label}</strong>
              {description ? <small>{description}</small> : null}
            </span>
            {badge > 0 ? <span className="more-row-badge">{badge > 99 ? '99+' : badge}</span> : null}
            <ChevronRight className="more-row-chevron" />
          </button>
        })}
      </div>
    </div> : null}
    {/* iOS never renders this one. It is kept for Android and the browser,
        where there is no UITabBar to inherit Liquid Glass from — but on iOS it
        is gone rather than hidden, so there is no window during startup where
        both bars draw or neither does. The layout still reserves the space
        through --tabbar-space. */}
    {nativeTabBarAvailable() ? null : <nav
      ref={navRef}
      className="bottom-tabs"
      aria-label="Main navigation"
      style={{
        '--tab-count': barTabs.length,
        '--lens-x': `${indicatorCenter}px`,
      } as React.CSSProperties}
      data-dragging={dragX !== null ? 'true' : undefined}
      onTouchStart={(event) => {
        const bar = navRef.current?.getBoundingClientRect()
        if (bar?.width) {
          const geo = { left: bar.left, width: bar.width, count: barTabs.length }
          touchBarRef.current = geo
          setBarGeometry(geo)
        }
        const index = trackThumb(event.touches[0]?.clientX ?? 0)
        touchStartIndexRef.current = index
        setDraggingIndex(index)
      }}
      onTouchMove={(event) => setDraggingIndex(trackThumb(event.touches[0]?.clientX ?? 0))}
      onTouchEnd={() => {
        cancelAnimationFrame(rafRef.current)
        // Only a real slide is handled here. A plain tap is left to the
        // button's own onClick, which keyboards and VoiceOver also use.
        const slid = draggingIndex !== null && draggingIndex !== touchStartIndexRef.current
        if (slid) {
          suppressClickRef.current = true
          openBarTab(draggingIndex)
        }
        touchStartIndexRef.current = null
        touchBarRef.current = null
        setDraggingIndex(null)
        setDragX(null)
      }}
      onTouchCancel={() => { releaseThumb(); touchStartIndexRef.current = null; touchBarRef.current = null; setDraggingIndex(null); setDragX(null) }}
    >
      {/* One bubble that slides, rather than four highlights that blink on and
          off. Rendered behind the buttons and ignoring pointer events. */}
      <span className="tab-indicator" aria-hidden="true" />
      {PRIMARY_TABS.map(({ id, label }) => {
        const Icon = TAB_ICONS[id]
        return <button
          key={id}
          type="button"
          data-tab={id}
          className={activeBarButton(tab) === id ? 'active' : ''}
          aria-label={`${label} tab`}
          aria-current={activeBarButton(tab) === id ? 'page' : undefined}
          // Set only while this tab acts as a disclosure — pressing Calendar from
          // the calendar opens the picker rather than re-navigating. The picker
          // itself carries the accessible name for what it contains.
          aria-expanded={id === 'calendar' && tab === 'calendar' ? calendarPickerOpen : undefined}
          onClick={() => { if (suppressClickRef.current) { suppressClickRef.current = false; return } chooseTab(id) }}
        >
          <span className="tab-icon-wrap"><Icon /></span>
          <span>{label}</span>
        </button>
      })}
      {/* Tasks, Meetings, Contacts and Settings live here. A badge earned on
          one of them still has to be visible from the bar, or moving the
          screen would quietly hide the notification with it. */}
      <button
        type="button"
        data-tab="more"
        className={activeBarButton(tab) === 'more' ? 'active' : ''}
        aria-label="More"
        aria-description={moreBadge > 0 ? `${moreBadge} pending` : undefined}
        aria-current={activeBarButton(tab) === 'more' ? 'page' : undefined}
        aria-expanded={moreOpen}
        onClick={() => { if (suppressClickRef.current) { suppressClickRef.current = false; return } setCalendarPickerOpen(false); setMoreOpen((open) => !open) }}
      >
        <span className="tab-icon-wrap">
          <MoreHorizontal />
          {moreBadge > 0
            ? <span className="tab-badge" aria-hidden="true">{moreBadge > 99 ? '99+' : moreBadge}</span>
            : null}
        </span>
        <span>More</span>
      </button>
    </nav>}
  </div></AccountBackgroundProvider>
}
