'use client'

import { updateCalendarEvent } from '@/lib/calendar/eventSave';

import { Suspense, useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { MonthView } from '@/components/MonthView'
import { MonthScrollView } from '@/components/calendar/MonthScrollView'
import { WeekView } from '@/components/WeekView'
import { DayView } from '@/components/DayView'
import { AIChat } from '@/components/chat/AIChat'
import { WALKTHROUGH_REVEAL_EVENT } from '@/lib/onboarding/walkthrough/events'
import { NavbarPortal } from '@/components/navigation/NavbarSlot'
import { fetchEventsJson, eventsFailureMessage } from '@/lib/calendar/fetchEventsWithRetry'
import { DashboardToolbar } from '@/components/calendar/DashboardToolbar'
import { CalendarPeriodSurface, useCalendarScrollDirection } from '@/components/calendar/scroll/CalendarPeriodSurface'
import { slideActivePager } from '@/components/calendar/scroll/HorizontalPeriodPager'
import { HorizontalPeriodPager } from '@/components/calendar/scroll/HorizontalPeriodPager'
import { calendarPeriodLabel, shiftCalendarPeriod } from '@/lib/calendar/periodPaging'
import {
  ASSISTANT_HIDDEN_KEY,
  EVENTS_SIDEBAR_OPEN_KEY,
  assistantStartsHidden,
  eventsSidebarStartsOpen,
  readStoredFlag,
  writeStoredFlag,
} from '@/lib/layout/panelDefaults'
import { EventsPanel } from '@/components/EventsPanel'
import { NewEventModal, type DelegationData } from '@/components/calendar/NewEventModal'
import { EventDetailsDialog } from '@/components/EventDetailsDialog'
import { toast } from '@/components/ui/use-toast'
import type { CalendarView } from '@/types/event'
import type { Event } from '@/types/event'
import { useAuth } from '@/providers/AuthProvider'
import { resolveUserGreetingName } from '@/lib/auth/authUser'
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight, ChevronDown, Check, X, ShieldAlert, MessageSquare, ListTodo, Plus, Calendar } from 'lucide-react'
import { RobotFace } from '@/components/robot/RobotFace'
import { useChatPanelWidth } from '@/hooks/useChatPanelWidth'
import { buildUnifiedEventsQuery } from '@/lib/calendarUx'
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts'
import { KeyboardShortcutsHelp } from '@/components/KeyboardShortcutsHelp'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { PERSONAL_CALENDAR_ID, SharedCalendarsSidebar, type SharedCalendar } from '@/components/SharedCalendarsSidebar'
import { publishVisibleCalendarIds, readVisibleCalendarIds } from '@/lib/sharedCalendars/visibility'
import {
  getAssistantDockClasses,
  getAssistantDockPosition,
  getAssistantRestoreButtonClasses,
  nextAssistantHiddenState,
} from '@/lib/chat/assistantRestore'
import { subscribeToNavigationOpen } from '@/lib/layout/navigationEvents'
import { MOBILE_NAV_MEDIA_QUERY } from '@/lib/layout/navigationViewport'
import {
  DEFAULT_MONTH_LAYOUT_MODE,
  defaultMonthLayoutModeForViewport,
  type MonthLayoutMode,
} from '../../../src/components/monthViewDensity'
import {
  MAX_DAY_SLOT_HEIGHT,
  MAX_MONTH_ZOOM,
  MAX_WEEK_SLOT_HEIGHT,
  MIN_DAY_SLOT_HEIGHT,
  MIN_MONTH_ZOOM,
  MIN_WEEK_SLOT_HEIGHT,
  zoomFromPinch,
  zoomFromWheel,
} from '@/lib/calendarZoom'
import { toClientEvents, type UnifiedEventsResponse } from '@/lib/calendar/unifiedEventMapper'

type SharedCalendarColorMap = Map<string, string>

type DashboardEventsResponse = UnifiedEventsResponse & {
  weekly_workload?: Array<{
    week_start: string
    week_end: string
    total_events: number
    assignments: number
    completed: number
    pending: number
  }>
}

type NeedsReviewItem = {
  id: string
  title: string
  description: string | null
  start_time: string
  end_time: string
  status: string
  updated_at: string | null
}

type AutomationConfirmationItem = {
  step_id: string
  run_id: string
  automation_id: string | null
  automation_name: string
  automation_description: string | null
  step_order: number
  contract_type: string
  risk_level: 'LOW' | 'MED' | 'HIGH' | 'IRREVERSIBLE'
  payload: Record<string, unknown>
  created_at: string
  run_created_at: string | null
}

type ConfirmationRiskFilter = 'ALL' | 'HIGH' | 'IRREVERSIBLE'

type EventData = Record<string, unknown>

type CalendarPinchState = {
  view: CalendarView
  startDistance: number
  startValue: number
  horizontalContentPoint: number
  verticalContentRatio: number
}

function touchDistance(touches: React.TouchList): number {
  const first = touches[0]
  const second = touches[1]
  if (!first || !second) return 0
  return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)
}

function touchMidpoint(touches: React.TouchList): { x: number; y: number } {
  const first = touches[0]
  const second = touches[1]
  if (!first || !second) return { x: 0, y: 0 }
  return {
    x: (first.clientX + second.clientX) / 2,
    y: (first.clientY + second.clientY) / 2,
  }
}

function DashboardContent() {
  const { user, loading } = useAuth()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { width: chatWidth, onMouseDown: onChatResizeMouseDown } = useChatPanelWidth()
  const [currentView, setCurrentView] = useState<CalendarView>('month')
  const [currentDate, setCurrentDate] = useState(new Date())
  const [selectedDate, setSelectedDate] = useState(new Date())
  const [visibleMonth, setVisibleMonth] = useState(new Date())
  const [isEventDialogOpen, setIsEventDialogOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<Event | null>(null)
  const [newEventDate, setNewEventDate] = useState<Date | null>(null)
  const [refreshEvents, setRefreshEvents] = useState(0)
  const [dayViewEvents, setDayViewEvents] = useState<Event[]>([])
  const [isSaving, setIsSaving] = useState(false)
  const [eventsLoadError, setEventsLoadError] = useState<string | null>(null)
  const [needsReviewCount, setNeedsReviewCount] = useState(0)
  const [reviewPanelOpen, setReviewPanelOpen] = useState(false)
  const [reviewItems, setReviewItems] = useState<NeedsReviewItem[]>([])
  const [resolvingId, setResolvingId] = useState<string | null>(null)
  const [pendingConfirmCount, setPendingConfirmCount] = useState(0)
  const [pendingHighCount, setPendingHighCount] = useState(0)
  const [pendingIrreversibleCount, setPendingIrreversibleCount] = useState(0)
  const [confirmPanelOpen, setConfirmPanelOpen] = useState(false)
  const [confirmItems, setConfirmItems] = useState<AutomationConfirmationItem[]>([])
  const [confirmingStepId, setConfirmingStepId] = useState<string | null>(null)
  const [confirmRiskFilter, setConfirmRiskFilter] = useState<ConfirmationRiskFilter>('ALL')
  const [bulkApprovingRisk, setBulkApprovingRisk] = useState<'LOW' | 'HIGH' | null>(null)
  const [sharedCalendars, setSharedCalendars] = useState<SharedCalendar[]>([])
  // Read the saved eye-toggle projection before calendar surfaces issue their
  // first request. Starting every session at Personal caused a flash (and a
  // fetch) of hidden personal classes before shared-calendar state hydrated.
  const [activeSharedCalendarIds, setActiveSharedCalendarIds] = useState<string[]>(
    () => readVisibleCalendarIds() ?? [PERSONAL_CALENDAR_ID],
  )
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false)
  const chatInputRef = useRef<HTMLInputElement>(null)
  const [assistantHeight, setAssistantHeight] = useState(340)
  const resizingAssistantRef = useRef(false)
  const resizeAssistantStartY = useRef(0)
  const resizeAssistantStartHeight = useRef(0)
  const [isMobileViewport, setIsMobileViewport] = useState(false)
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true)
  const [tasksSheetOpen, setTasksSheetOpen] = useState(false)
  const [calendarsSheetOpen, setCalendarsSheetOpen] = useState(false)
  const [eventsDrawerOpen, setEventsDrawerOpen] = useState(false)
  // The assistant covers the calendar, so it starts collapsed; the events
  // sidebar starts shown. Both remember an explicit choice (lib/layout/panelDefaults).
  const [chatHidden, setChatHidden] = useState(true)

  useEffect(() => {
    setChatHidden(!sessionStorage.getItem('pairedReschedule') && assistantStartsHidden(readStoredFlag(ASSISTANT_HIDDEN_KEY)))
    setRightSidebarOpen(eventsSidebarStartsOpen(readStoredFlag(EVENTS_SIDEBAR_OPEN_KEY)))
  }, [])
  const toggleChatHidden = useCallback(() => {
    setChatHidden((prev) => {
      const next = nextAssistantHiddenState(prev)
      writeStoredFlag(ASSISTANT_HIDDEN_KEY, next)
      return next
    })
  }, [])
  const toggleEventsSidebar = useCallback(() => {
    setRightSidebarOpen((prev) => {
      writeStoredFlag(EVENTS_SIDEBAR_OPEN_KEY, !prev)
      return !prev
    })
  }, [])

  // The intro highlights the assistant, which is only on screen when shown.
  // Not remembered: after the intro the assistant is collapsed again next load.
  useEffect(() => {
    // globalThis.Event: this file imports a calendar `Event` type that shadows the DOM one.
    const reveal = (event: globalThis.Event) => {
      if ((event as CustomEvent<{ panel?: string }>).detail?.panel !== 'assistant') return
      setChatHidden(false)
    }
    window.addEventListener(WALKTHROUGH_REVEAL_EVENT, reveal)
    return () => window.removeEventListener(WALKTHROUGH_REVEAL_EVENT, reveal)
  }, [])

  useEffect(() => subscribeToNavigationOpen(() => {
    setChatHidden((hidden) => {
      if (hidden) return hidden
      writeStoredFlag(ASSISTANT_HIDDEN_KEY, true)
      return true
    })
  }), [])
  // Comfortable is deliberately independent from zoom. The old mobile toggle
  // coupled "Dense" to a fixed zoom value, so pinching could silently switch
  // layouts. Mobile now opens in Comfortable and both profiles share the same
  // continuous zoom state.
  const [monthLayoutMode, setMonthLayoutMode] = useState<MonthLayoutMode>(DEFAULT_MONTH_LAYOUT_MODE)
  const monthLayoutViewportInitializedRef = useRef(false)
  const [monthZoom, setMonthZoom] = useState(1)
  const [weekSlotHeight, setWeekSlotHeight] = useState(64)
  const [daySlotHeight, setDaySlotHeight] = useState(64)
  const calendarZoomSurfaceRef = useRef<HTMLDivElement>(null)
  const mobileCalendarSurfaceRef = useRef<HTMLDivElement>(null)
  const pinchStateRef = useRef<CalendarPinchState | null>(null)
  const pinchScrollFrameRef = useRef<number | null>(null)
  const initializedSharedCalendarsRef = useRef(false)
  const knownSharedCalendarIdsRef = useRef<Set<string>>(new Set())

  const sharedCalendarColorMap = useMemo<SharedCalendarColorMap>(
    () => new Map(sharedCalendars.map((calendar) => [calendar.id, calendar.color])),
    [sharedCalendars],
  )
  const visibleSharedCalendarIds = useMemo(
    () => activeSharedCalendarIds.filter((id) => id !== PERSONAL_CALENDAR_ID),
    [activeSharedCalendarIds],
  )
  const includePersonalCalendar = activeSharedCalendarIds.includes(PERSONAL_CALENDAR_ID)
  const writableSharedCalendars = useMemo(
    () => sharedCalendars.filter((calendar) => calendar.role !== 'viewer'),
    [sharedCalendars],
  )
  const preferredCreateCalendarId = useMemo(
    () => visibleSharedCalendarIds.find((id) => writableSharedCalendars.some((calendar) => calendar.id === id)) ?? null,
    [visibleSharedCalendarIds, writableSharedCalendars],
  )

  useEffect(() => {
    if (!loading && !user) {
      router.push('/auth/signin');
      return;
    }
  }, [user, loading, router]);

  // Auto-resync Google/Canvas on mount (debounced to 15 min)
  useEffect(() => {
    if (!user) return
    const SYNC_KEY = 'scholarcal.lastAutoSync'
    const FIFTEEN_MIN = 15 * 60 * 1000
    const lastSync = localStorage.getItem(SYNC_KEY)
    if (lastSync && Date.now() - Number(lastSync) < FIFTEEN_MIN) return
    localStorage.setItem(SYNC_KEY, String(Date.now()))
    fetch('/api/integrations/google/sync', { method: 'POST', credentials: 'include' }).catch(() => {})
    fetch('/api/integrations/canvas/events', { credentials: 'include' }).catch(() => {})
  }, [user])

  useEffect(() => {
    const connected = searchParams.get('connected')
    const error = searchParams.get('error')

    if (connected === 'microsoft') {
      toast({ title: 'Microsoft Calendar connected', description: 'Syncing your events...' })
      setTimeout(() => setRefreshEvents((prev) => prev + 1), 3000)
      router.replace(pathname)
      return
    }

    if (error === 'microsoft_access_denied') {
      toast({ title: 'Microsoft Calendar connection cancelled', description: 'No changes were made.' })
      router.replace(pathname)
      return
    }

    if (error === 'microsoft_token_failed') {
      toast({ title: 'Could not connect Microsoft Calendar', description: 'Please try again.', variant: 'destructive' })
      router.replace(pathname)
      return
    }

    if (error === 'microsoft_AADSTS50011') {
      toast({ title: 'Redirect URI mismatch', description: 'Check the Azure app registration callback URL in Settings.', variant: 'destructive' })
      router.replace(pathname)
      return
    }

    const billing = searchParams.get('billing')
    if (billing === 'success') {
      toast({ title: 'Subscription activated!', description: 'Welcome to your new plan.' })
      router.replace(pathname)
      return
    }
    if (billing === 'cancelled') {
      toast({ title: 'Checkout cancelled', description: 'No changes were made.' })
      router.replace(pathname)
    }
  }, [searchParams, pathname, router])

  useEffect(() => {
    const media = window.matchMedia(MOBILE_NAV_MEDIA_QUERY)

    const update = () => {
      setIsMobileViewport(media.matches)
      if (!monthLayoutViewportInitializedRef.current) {
        setMonthLayoutMode(defaultMonthLayoutModeForViewport(media.matches))
        monthLayoutViewportInitializedRef.current = true
      }
    }

    update()
    media.addEventListener('change', update)
    return () => {
      media.removeEventListener('change', update)
    }
  }, [])

  useEffect(() => {
    const handleNewEventDialog = () => {
      setEditingEvent(null)
      setNewEventDate(new Date())
      setIsEventDialogOpen(true)
    }

    window.addEventListener('openNewEventDialog', handleNewEventDialog)
    return () => window.removeEventListener('openNewEventDialog', handleNewEventDialog)
  }, [])

  useEffect(() => {
    const refreshHandler = () => setRefreshEvents((prev) => prev + 1)
    window.addEventListener('refreshCalendarEvents', refreshHandler)
    window.addEventListener('calendarRefresh', refreshHandler)
    return () => {
      window.removeEventListener('refreshCalendarEvents', refreshHandler)
      window.removeEventListener('calendarRefresh', refreshHandler)
    }
  }, [])

  // Initialize assistant height from localStorage
  useEffect(() => {
    const saved = localStorage.getItem('scholarcal.assistant.height')
    if (saved) {
      setAssistantHeight(parseInt(saved, 10))
    }
  }, [])

  // Assistant panel vertical resize
  useEffect(() => {
    const onMove = (event: MouseEvent | TouchEvent) => {
      if (!resizingAssistantRef.current || isMobileViewport) return
      let clientY = 0
      if ('touches' in event) {
        clientY = event.touches[0].clientY
      } else {
        clientY = event.clientY
      }
      const dy = clientY - resizeAssistantStartY.current
      const next = Math.max(180, Math.min(800, resizeAssistantStartHeight.current + dy))
      setAssistantHeight(next)
    }
    const onUp = () => {
      if (resizingAssistantRef.current) {
        resizingAssistantRef.current = false
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
        // Save the new height after dragging ends
        setAssistantHeight((current) => {
          localStorage.setItem('scholarcal.assistant.height', current.toString())
          return current
        })
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onUp)
    }
  }, [isMobileViewport])

  const handleAssistantResizeMouseDown = (event: React.MouseEvent) => {
    if (isMobileViewport) return
    event.preventDefault()
    resizingAssistantRef.current = true
    resizeAssistantStartY.current = event.clientY
    resizeAssistantStartHeight.current = assistantHeight
    document.body.style.cursor = 'ns-resize'
    document.body.style.userSelect = 'none'
  }

  // Poll needs_review count — refetches when user logs in, after a sync, or after resolving
  useEffect(() => {
    if (!user) return
    fetch('/api/unified/needs-review?view=count', { credentials: 'include' })
      .then(r => r.ok ? r.json() : { count: 0 })
      .then(d => setNeedsReviewCount(d.count ?? 0))
      .catch(() => {})
  }, [user, refreshEvents])

  useEffect(() => {
    if (!user) return
    fetch('/api/automations/confirmations?view=count', { credentials: 'include' })
      .then(r => r.ok ? r.json() : { count: 0 })
      .then(d => setPendingConfirmCount(d.count ?? 0))
      .catch(() => setPendingConfirmCount(0))
  }, [user, refreshEvents])

  useEffect(() => {
    if (!user) return
    fetch('/api/automations/confirmations?view=count&risk=HIGH', { credentials: 'include' })
      .then(r => r.ok ? r.json() : { count: 0 })
      .then(d => setPendingHighCount(d.count ?? 0))
      .catch(() => setPendingHighCount(0))
  }, [user, refreshEvents])

  useEffect(() => {
    if (!user) return
    fetch('/api/automations/confirmations?view=count&risk=IRREVERSIBLE', { credentials: 'include' })
      .then(r => r.ok ? r.json() : { count: 0 })
      .then(d => setPendingIrreversibleCount(d.count ?? 0))
      .catch(() => setPendingIrreversibleCount(0))
  }, [user, refreshEvents])

  useEffect(() => {
    if (initializedSharedCalendarsRef.current) {
      const nextIds = sharedCalendars.map((calendar) => calendar.id)
      const unseenIds = nextIds.filter((id) => !knownSharedCalendarIdsRef.current.has(id))
      knownSharedCalendarIdsRef.current = new Set(nextIds)

      if (unseenIds.length === 0) return

      setActiveSharedCalendarIds((prev) => {
        const next = new Set(prev)
        for (const id of unseenIds) {
          next.add(id)
        }
        return Array.from(next)
      })
      return
    }

    if (sharedCalendars.length > 0) {
      initializedSharedCalendarsRef.current = true
      knownSharedCalendarIdsRef.current = new Set(sharedCalendars.map((calendar) => calendar.id))
      const availableIds = [PERSONAL_CALENDAR_ID, ...sharedCalendars.map((calendar) => calendar.id)]
      const available = new Set(availableIds)
      const savedIds = readVisibleCalendarIds()
      setActiveSharedCalendarIds(savedIds === null
        ? availableIds
        : savedIds.filter((id) => available.has(id)))
    }
  }, [sharedCalendars])

  useEffect(() => {
    if (!initializedSharedCalendarsRef.current) return
    publishVisibleCalendarIds(activeSharedCalendarIds)
  }, [activeSharedCalendarIds])

  const fetchReviewItems = async () => {
    const r = await fetch('/api/unified/needs-review?view=list', { credentials: 'include' })
    if (!r.ok) return
    const d = await r.json()
    setReviewItems(d.items ?? d.list ?? [])
  }

  const handleOpenReviewPanel = async () => {
    await fetchReviewItems()
    setReviewPanelOpen(true)
  }

  const handleResolve = async (id: string, action: 'accept' | 'dismiss') => {
    setResolvingId(id)
    try {
      const r = await fetch('/api/unified/needs-review/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action }),
        credentials: 'include',
      })
      if (r.ok) {
        setReviewItems(prev => prev.filter(item => item.id !== id))
        setNeedsReviewCount(prev => Math.max(0, prev - 1))
        setRefreshEvents(prev => prev + 1)
      }
    } catch { /* silent */ }
    finally { setResolvingId(null) }
  }

  const fetchConfirmItems = async (risk: ConfirmationRiskFilter = confirmRiskFilter) => {
    const params = new URLSearchParams({ view: 'list', limit: '25' })
    if (risk !== 'ALL') params.set('risk', risk)
    const r = await fetch(`/api/automations/confirmations?${params.toString()}`, { credentials: 'include' })
    if (!r.ok) return
    const d = await r.json()
    setConfirmItems((d.items ?? []) as AutomationConfirmationItem[])
  }

  const handleOpenConfirmPanel = async () => {
    await fetchConfirmItems(confirmRiskFilter)
    setConfirmPanelOpen(true)
  }

  const handleConfirmAction = async (stepId: string, action: 'approve' | 'reject') => {
    setConfirmingStepId(stepId)
    try {
      const r = await fetch(`/api/automations/confirmations/${stepId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action }),
      })
      if (!r.ok) throw new Error('Failed to submit confirmation')
      setConfirmItems(prev => prev.filter(i => i.step_id !== stepId))
      setPendingConfirmCount(prev => Math.max(0, prev - 1))
      if (action === 'approve') {
        const approvedStep = confirmItems.find(i => i.step_id === stepId)
        if (approvedStep?.risk_level === 'HIGH') setPendingHighCount(prev => Math.max(0, prev - 1))
        if (approvedStep?.risk_level === 'IRREVERSIBLE') setPendingIrreversibleCount(prev => Math.max(0, prev - 1))
      }
      setRefreshEvents(prev => prev + 1)
      toast({
        title: action === 'approve' ? 'Automation approved' : 'Automation rejected',
      })
    } catch (e) {
      toast({
        title: 'Confirmation failed',
        description: e instanceof Error ? e.message : 'Request failed',
        variant: 'destructive',
      })
    } finally {
      setConfirmingStepId(null)
    }
  }

  const handleBulkApprove = async (risk: 'LOW' | 'HIGH') => {
    const phrase = `APPROVE_ALL_${risk}`
    const typed = window.prompt(`Guardrail: type ${phrase} to approve up to 25 ${risk} steps.`)
    if (typed !== phrase) {
      toast({
        title: 'Bulk approval canceled',
        description: 'Guardrail phrase did not match.',
      })
      return
    }

    setBulkApprovingRisk(risk)
    try {
      const r = await fetch('/api/automations/confirmations/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          risk_level: risk,
          limit: 25,
          confirm_text: phrase,
        }),
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok && r.status !== 207) {
        throw new Error(data.error ?? 'Bulk approval failed')
      }

      const approved = Number(data.approved ?? 0)
      const failed = Number(data.failed ?? 0)

      setRefreshEvents(prev => prev + 1)
      await fetchConfirmItems(confirmRiskFilter)
      toast({
        title: `Bulk ${risk} approval complete`,
        description: failed > 0
          ? `${approved} approved, ${failed} failed`
          : `${approved} approved`,
      })
    } catch (e) {
      toast({
        title: 'Bulk approval failed',
        description: e instanceof Error ? e.message : 'Request failed',
        variant: 'destructive',
      })
    } finally {
      setBulkApprovingRisk(null)
    }
  }

  const getDayWindow = (d = new Date()) => {
    const start = new Date(d)
    start.setHours(0, 0, 0, 0)

    const end = new Date(d)
    end.setHours(23, 59, 59, 999)

    return { start: start.toISOString(), end: end.toISOString() }
  }

  const fetchUnifiedEventsForDate = async (
    date: Date,
    userId: string,
    sharedCalendarIds: string[],
    includePersonal: boolean,
  ): Promise<Event[]> => {
    const { start, end } = getDayWindow(date)
    const params = buildUnifiedEventsQuery({
      start,
      end,
      source: 'all',
      sharedCalendarIds,
      includePersonal,
    })

    const data = await fetchEventsJson<DashboardEventsResponse>(`/api/unified/events?${params.toString()}`)
    return toClientEvents(data.events, (event) => ({
      userId,
      // A shared calendar's colour wins over the event's own.
      ...(event.shared_calendar_id
        ? { colorOverride: sharedCalendarColorMap.get(event.shared_calendar_id) ?? event.color ?? null }
        : {}),
    }))
  }

  useEffect(() => {
    if (!user) return

    let mounted = true

    const fetchInitialEvents = async () => {
      try {
        setEventsLoadError(null)
        const mapped = await fetchUnifiedEventsForDate(
          currentDate,
          user.id,
          visibleSharedCalendarIds,
          includePersonalCalendar,
        )
        if (!mounted) return
        setDayViewEvents(mapped)
      } catch (error) {
        if (!mounted) return
        console.error('Error fetching initial events:', error)
        setEventsLoadError('Could not load calendar events. Please try again.')
        setDayViewEvents([])
        toast({
          title: 'Error',
          description: eventsFailureMessage(error),
          variant: 'destructive'
        })
      }
    }

    fetchInitialEvents()

    return () => {
      mounted = false
    }
  }, [user, currentDate, visibleSharedCalendarIds.join(','), includePersonalCalendar, sharedCalendarColorMap])

  useEffect(() => {
    if (currentView !== 'day' || !user) return

    let mounted = true

    const fetchDayEvents = async () => {
      try {
        setEventsLoadError(null)
        const mapped = await fetchUnifiedEventsForDate(
          currentDate,
          user.id,
          visibleSharedCalendarIds,
          includePersonalCalendar,
        )
        if (!mounted) return
        setDayViewEvents(mapped)
      } catch (error) {
        if (!mounted) return
        console.error('Error fetching day events:', error)
        setEventsLoadError('Could not load calendar events. Please try again.')
        setDayViewEvents([])
        toast({
          title: 'Error',
          description: eventsFailureMessage(error),
          variant: 'destructive'
        })
      }
    }

    fetchDayEvents()

    return () => {
      mounted = false
    }
  }, [currentView, currentDate, refreshEvents, user, visibleSharedCalendarIds.join(','), includePersonalCalendar, sharedCalendarColorMap])

  const handleDateClick = (date: Date) => {
    setSelectedDate(date)
  }

  const handleDateDoubleClick = (date: Date) => {
    setSelectedDate(date)
    setEditingEvent(null)
    setNewEventDate(date)
    setIsEventDialogOpen(true)
  }

  const [externalEventDetail, setExternalEventDetail] = useState<Event | null>(null)

  const handleEventClick = (event: Event) => {
    const provider = (event as any).provider
    const ownedLocalId = (event as any).owned_user_event_id as string | null | undefined
    // A ScholarCal-owned event mirrored to a provider comes back tagged with the
    // provider but carries the id of its editable user_events row. Edit the
    // underlying local event so participants, reminders, and conferencing work.
    if (ownedLocalId) {
      setSelectedDate(new Date(event.start_time))
      setEditingEvent({ ...event, id: ownedLocalId, provider: 'local' })
      setIsEventDialogOpen(true)
      return
    }
    if (provider === 'google' || provider === 'microsoft' || provider === 'canvas') {
      // Genuinely external events are read-only — show details dialog instead of edit modal
      setExternalEventDetail(event)
      return
    }
    setSelectedDate(new Date(event.start_time))
    setEditingEvent(event)
    setIsEventDialogOpen(true)
  }

  useEffect(() => {
    const eventId = searchParams.get('event')
    if (!eventId) return
    let active = true
    void fetch(`/api/events/${encodeURIComponent(eventId)}`, { credentials: 'include' })
      .then(response => response.ok ? response.json() : null)
      .then(body => {
        const event = body?.id === eventId ? body : null
        if (!active || !event) return
        setSelectedDate(new Date(event.start_time))
        setEditingEvent(event)
        setIsEventDialogOpen(true)
      }).catch(() => {})
    return () => { active = false }
  }, [searchParams])

  const handleEventDoubleClick = (event: Event) => {
    console.log('Event double clicked:', event)
  }

  const handleTimeSlotClick = (date: Date) => {
    setSelectedDate(date)
  }

  // ── Delegation / negotiation state ──────────────────────────────────────
  type ActiveNegotiation = { conversationId: string; targetName: string; status: string }
  const [activeNegotiations, setActiveNegotiations] = useState<Map<string, ActiveNegotiation>>(() => {
    if (typeof window === 'undefined') return new Map()
    try {
      const stored = localStorage.getItem('scholarcal.negotiations.active')
      if (stored) {
        const entries = JSON.parse(stored) as [string, ActiveNegotiation][]
        return new Map(entries)
      }
    } catch {}
    return new Map()
  })

  // Persist active negotiations to localStorage
  useEffect(() => {
    if (activeNegotiations.size === 0) {
      localStorage.removeItem('scholarcal.negotiations.active')
    } else {
      localStorage.setItem('scholarcal.negotiations.active', JSON.stringify([...activeNegotiations.entries()]))
    }
  }, [activeNegotiations])

  // Poll negotiation status every 15s when there are active negotiations
  useEffect(() => {
    if (activeNegotiations.size === 0) return
    const pollStatus = async () => {
      const ids = [...activeNegotiations.keys()].join(',')
      try {
        const res = await fetch(`/api/agent/negotiations/status?ids=${ids}`, { credentials: 'include' })
        if (!res.ok) return
        const data = await res.json()
        const negotiations = data.negotiations as Array<{ conversationId: string; status: string; subject?: string; agreedTimeStart?: string }>
        let changed = false
        const next = new Map(activeNegotiations)
        for (const neg of negotiations) {
          const current = next.get(neg.conversationId)
          if (!current) continue
          if (neg.status === 'agreed') {
            toast({ title: 'Meeting confirmed', description: `Meeting with ${current.targetName} has been scheduled.` })
            next.delete(neg.conversationId)
            changed = true
          } else if (neg.status === 'declined' || neg.status === 'expired' || neg.status === 'cancelled') {
            toast({ title: 'Negotiation ended', description: `${current.targetName}: ${neg.status}` })
            next.delete(neg.conversationId)
            changed = true
          }
        }
        if (changed) {
          setActiveNegotiations(next)
          setRefreshEvents(prev => prev + 1)
        }
      } catch {}
    }
    pollStatus()
    const interval = setInterval(pollStatus, 15000)
    return () => clearInterval(interval)
  }, [activeNegotiations.size]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleDelegate = async (data: DelegationData) => {
    try {
      const res = await fetch('/api/agent/delegate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: data.title,
          participants: data.participants.filter(p => p.email).map(p => ({ email: p.email })),
          durationMinutes: data.params.durationMinutes,
          timeframeStart: data.params.timeframeStart,
          timeframeEnd: data.params.timeframeEnd,
          urgency: data.params.urgency,
          conferencing: data.params.conferencing,
          message: data.params.message,
        }),
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error ?? 'Delegation failed')
      }

      const { results } = await res.json() as { results: Array<{ conversationId: string; status: string; message: string }> }
      const next = new Map(activeNegotiations)

      for (let i = 0; i < results.length; i++) {
        const result = results[i]
        const participant = data.participants.filter(p => p.email)[i]
        const name = participant?.name ?? participant?.email ?? 'contact'

        if (result.status === 'proposal_sent') {
          toast({ title: 'Negotiation started', description: `Scheduling with ${name}...` })
          next.set(result.conversationId, { conversationId: result.conversationId, targetName: name, status: result.status })
        } else if (result.status === 'email_fallback') {
          toast({ title: 'Email fallback', description: `${name} is not on the platform` })
        } else if (result.status === 'error') {
          toast({ title: 'Error', description: result.message, variant: 'destructive' })
        }
      }

      setActiveNegotiations(next)
      setRefreshEvents(prev => prev + 1)
    } catch (err) {
      toast({ title: 'Delegation failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' })
    }
  }

  // Invite participants to an existing event: paired agents negotiate the time,
  // everyone else receives an email invitation. Reuses the delegate/negotiate
  // pipeline, seeded with the event's own day and duration.
  const handleInviteToEvent = async (data: {
    eventId: string
    title: string
    startTime: string
    endTime: string
    participants: Array<{ name: string; email: string | null }>
  }) => {
    const invitable = data.participants.filter((p) => p.email) as Array<{ name: string; email: string }>
    if (invitable.length === 0) return
    try {
      const start = new Date(data.startTime)
      const end = new Date(data.endTime)
      const durationMinutes = Math.max(15, Math.min(480, Math.round((end.getTime() - start.getTime()) / 60000) || 60))
      const day = new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

      const res = await fetch('/api/agent/delegate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: data.title,
          participants: invitable.map((p) => ({ email: p.email })),
          durationMinutes,
          timeframeStart: day,
          timeframeEnd: day,
          urgency: 'normal',
          message: `You're invited to "${data.title}".`,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error ?? 'Invite failed')
      }
      const { results } = await res.json() as { results: Array<{ conversationId: string; status: string; message: string }> }
      const next = new Map(activeNegotiations)
      for (let i = 0; i < results.length; i++) {
        const result = results[i]
        const name = invitable[i]?.name ?? invitable[i]?.email ?? 'contact'
        if (result.status === 'proposal_sent') {
          toast({ title: 'Negotiation started', description: `${name}'s agent is negotiating the time.` })
          next.set(result.conversationId, { conversationId: result.conversationId, targetName: name, status: result.status })
        } else if (result.status === 'email_fallback') {
          toast({ title: 'Invitation emailed', description: `${name} isn't paired yet — sent an email invitation.` })
        } else if (result.status === 'error') {
          toast({ title: 'Could not invite', description: result.message, variant: 'destructive' })
        }
      }
      setActiveNegotiations(next)
      setRefreshEvents((prev) => prev + 1)
    } catch (err) {
      toast({ title: 'Invite failed', description: err instanceof Error ? err.message : 'Unknown error', variant: 'destructive' })
    }
  }

  const handleEventSave = async (eventData: EventData) => {
    try {
      const commandId = crypto.randomUUID();
      const createEvent = async (availabilityOverride: boolean) => {
        const response = await fetch('/api/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            ...eventData,
            status: 'scheduled',
            command_id: commandId,
            availability_override: availabilityOverride,
          }),
        });
        const text = await response.text();
        let data: any;
        try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
        return { response, data };
      };

      let result = await createEvent(false);
      if (result.response.status === 409 && result.data.requires_override) {
        const conflictCount = Array.isArray(result.data.conflicts) ? result.data.conflicts.length : 0;
        const proceed = window.confirm(
          result.data.code === 'LIVE_AVAILABILITY_UNAVAILABLE'
            ? 'ScholarCal could not verify live availability on every selected calendar. Keep this as a proposal and confirm anyway?'
            : `This time has ${conflictCount || 'one or more'} conflict${conflictCount === 1 ? '' : 's'}. Create it anyway?`,
        );
        if (!proceed) return;
        result = await createEvent(true);
      }
      if (!result.response.ok) {
        throw new Error(result.data.error || result.data.message || 'Failed to create event');
      }
      const responseData = result.data;

      setDayViewEvents([...dayViewEvents, responseData.data]);
      setNewEventDate(null);
      setRefreshEvents(prev => prev + 1);
      const conferencing = responseData.conferencing as {
        status?: 'success' | 'pending' | 'failed'
        error?: string | null
      } | undefined
      const conferenceFailed = conferencing?.status === 'failed'
      const conferencePending = conferencing?.status === 'pending'
      toast({
        title: conferenceFailed ? 'Event created without meeting link' : 'Event created',
        description: conferenceFailed
          ? conferencing.error || responseData.message || 'The calendar event was saved, but its meeting link could not be created.'
          : conferencePending
            ? 'The calendar event was saved. Its meeting link is still generating.'
            : responseData.message || 'Event created successfully',
        ...(conferenceFailed ? { variant: 'destructive' as const } : {}),
      });

    } catch (error) {
      console.error('Event creation failed:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to create event',
        variant: 'destructive'
      });
      throw error;
    }
  };

  const handleEventUpdate = async (eventId: string, eventData: EventData) => {
    const result = await updateCalendarEvent(eventId, eventData)
    setRefreshEvents(prev => prev + 1)
    setEditingEvent(null)
    setNewEventDate(null)
    if (result.conferencing?.status === 'failed') {
      toast({ title: 'Saved without meeting link', description: result.conferencing.error, variant: 'destructive' })
    } else {
      toast({ title: 'Success', description: 'Event updated successfully' })
    }
  }

  const handleEventDelete = async (eventId: string) => {
    try {
      const response = await fetch(`/api/events?id=${eventId}`, {
        method: 'DELETE',
        credentials: 'include',
      })

      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body.error ?? 'Failed to delete event')
      }

      setRefreshEvents(prev => prev + 1)
      setEditingEvent(null)
      setNewEventDate(null)
      toast({ title: 'Success', description: 'Event deleted successfully' })
    } catch (error) {
      console.error('Event delete failed:', error)
      toast({
        title: 'Error',
        description: 'Failed to delete event',
        variant: 'destructive',
      })
    }
  }

  const scrollDirection = useCalendarScrollDirection()
  const shiftPeriod = useCallback((delta: number) => {
    const d = shiftCalendarPeriod(currentView, selectedDate, delta)
    if (currentView === 'month') setVisibleMonth(new Date(d.getFullYear(), d.getMonth(), 1))
    setSelectedDate(d)
  }, [selectedDate, currentView])
  // CAL-SLIDE: in horizontal mode the arrows slide the pager; it shifts the date when the slide settles.
  const handlePreviousPeriod = useCallback(() => {
    if (scrollDirection === 'horizontal' && slideActivePager(-1)) return
    shiftPeriod(-1)
  }, [shiftPeriod, scrollDirection])
  const handleNextPeriod = useCallback(() => {
    if (scrollDirection === 'horizontal' && slideActivePager(1)) return
    shiftPeriod(1)
  }, [shiftPeriod, scrollDirection])

  const applyPinchZoom = useCallback((view: CalendarView, value: number) => {
    if (view === 'month') {
      setMonthZoom(value)
      return
    }
    if (view === 'week') {
      setWeekSlotHeight(value)
      return
    }
    setDaySlotHeight(value)
  }, [])

  // React delegates touch events, and Safari may treat the delegated listener
  // as passive. A local non-passive guard keeps a two-finger calendar gesture
  // from becoming browser page zoom while leaving ordinary one-finger scroll
  // untouched.
  useEffect(() => {
    if (!isMobileViewport || loading) return
    const surface = mobileCalendarSurfaceRef.current
    if (!surface) return

    const preventBrowserPinch = (event: TouchEvent) => {
      if (event.touches.length === 2) event.preventDefault()
    }
    const preventSafariGesture: EventListener = (event) => event.preventDefault()
    surface.addEventListener('touchstart', preventBrowserPinch, { passive: false })
    surface.addEventListener('touchmove', preventBrowserPinch, { passive: false })
    surface.addEventListener('gesturestart', preventSafariGesture, { passive: false })
    surface.addEventListener('gesturechange', preventSafariGesture, { passive: false })

    return () => {
      surface.removeEventListener('touchstart', preventBrowserPinch)
      surface.removeEventListener('touchmove', preventBrowserPinch)
      surface.removeEventListener('gesturestart', preventSafariGesture)
      surface.removeEventListener('gesturechange', preventSafariGesture)
    }
  }, [isMobileViewport, loading])

  // React's delegated wheel listener may be passive in Chromium/WebKit. Use a
  // local non-passive listener so Ctrl/Cmd + wheel always zooms the calendar
  // rather than the entire page.
  useEffect(() => {
    if (loading) return
    const surface = calendarZoomSurfaceRef.current
    if (!surface) return

    const handleWheelZoom = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      event.preventDefault()

      if (currentView === 'month') {
        setMonthZoom((previous) => zoomFromWheel(previous, event.deltaY, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM))
      } else if (currentView === 'week') {
        setWeekSlotHeight((previous) => zoomFromWheel(previous, event.deltaY, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT))
      } else {
        setDaySlotHeight((previous) => zoomFromWheel(previous, event.deltaY, MIN_DAY_SLOT_HEIGHT, MAX_DAY_SLOT_HEIGHT))
      }
    }

    surface.addEventListener('wheel', handleWheelZoom, { passive: false })
    return () => surface.removeEventListener('wheel', handleWheelZoom)
  }, [currentView, loading])

  useEffect(() => () => {
    if (pinchScrollFrameRef.current != null) cancelAnimationFrame(pinchScrollFrameRef.current)
  }, [])

  const mobileMonthFeed = useMemo(() => {
    const anchor = new Date(selectedDate)
    const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
    return Array.from({ length: 14 }, (_, index) => new Date(start.getFullYear(), start.getMonth() + index, 1))
  }, [selectedDate])

  useKeyboardShortcuts({
    onNewEvent: () => {
      setEditingEvent(null)
      setNewEventDate(new Date())
      setIsEventDialogOpen(true)
    },
    onToday: () => setSelectedDate(new Date()),
    onViewMonth: () => setCurrentView('month'),
    onViewWeek: () => setCurrentView('week'),
    onViewDay: () => setCurrentView('day'),
    onToggleCalendarDensity: () => {
      setMonthLayoutMode((previous) => previous === 'comfortable' ? 'dense' : 'comfortable')
    },
    onPrevious: handlePreviousPeriod,
    onNext: handleNextPeriod,
    onEscape: () => {
      setIsEventDialogOpen(false)
      setShortcutsHelpOpen(false)
    },
    onFocusChat: () => {
      const chatInput = document.querySelector<HTMLInputElement>('[data-chat-input]')
      chatInput?.focus()
    },
    onShowHelp: () => setShortcutsHelpOpen(true),
    onToggleChat: toggleChatHidden,
    onToggleEventsPanel: isMobileViewport ? undefined : toggleEventsSidebar,
    // On a narrow viewport the calendar list lives in a sheet; on a wide one it
    // is always on screen, so the key scrolls it into view instead of opening
    // something that is already open.
    onOpenSharedCalendars: () => {
      if (isMobileViewport) {
        setCalendarsSheetOpen(true)
        return
      }
      document.querySelector('[data-tour="shared-calendars"]')
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    },
  })

  /**
   * One period of the desktop calendar. The vertical layout uses it for week and
   * day; the horizontal pager uses it for every page.
   */
  const renderDesktopPeriod = (date: Date) => {
    if (currentView === 'month') {
      return (
        <div className="h-full overflow-y-auto overflow-x-hidden" data-page-scroll>
          <MonthView
            currentDate={date}
            onDateClick={handleDateClick}
            onDateDoubleClick={handleDateDoubleClick}
            onEventClick={handleEventClick}
            refreshKey={refreshEvents}
            sharedCalendarIds={visibleSharedCalendarIds}
            includePersonalCalendar={includePersonalCalendar}
            layoutMode={monthLayoutMode}
            zoom={monthZoom}
          />
        </div>
      )
    }
    const TimeGrid = currentView === 'week' ? WeekView : DayView
    return (
      <TimeGrid
        currentDate={date}
        onEventClick={handleEventClick}
        onTimeSlotClick={handleTimeSlotClick}
        refreshKey={refreshEvents}
        onEventDeleted={() => setRefreshEvents(prev => prev + 1)}
        sharedCalendarIds={visibleSharedCalendarIds}
        includePersonalCalendar={includePersonalCalendar}
        slotHeight={currentView === 'week' ? weekSlotHeight : daySlotHeight}
      />
    )
  }

  if (loading) {
    return (
      <div className="h-full p-4 md:p-6">
        <Card className="h-full">
          <CardHeader>
            <Skeleton className="h-8 w-[200px]" />
            <Skeleton className="h-4 w-[300px]" />
          </CardHeader>
          <CardContent className="h-[calc(100%-6rem)]">
            <div className="flex h-full gap-6">
              <Skeleton className="flex-1 h-[600px]" />
              <Skeleton className="w-80 h-[600px]" />
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <>
      <div className="h-full">
        <div className="h-full flex flex-col">
          {/* Desktop needs only a sliver here now that its controls sit in the app bar. */}
          <div className={isMobileViewport ? 'px-4 py-3 md:px-6 space-y-2' : 'px-6 pt-2'}>
            {isMobileViewport && (
              <div className="space-y-2 lg:hidden" data-dashboard-mobile-header>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg">ScholarCal</CardTitle>
                  {/* Show the selected day's date instead of a Today button — the
                      jump-to-today caused a small scroll jump when clicking the grid. */}
                  <span className="text-sm font-medium text-muted-foreground">
                    {selectedDate.toLocaleDateString('default', { weekday: 'short', month: 'short', day: 'numeric' })}
                  </span>
                </div>

                <div className="flex items-center gap-2 rounded-full border border-border bg-background/90 p-1">
                  <Button variant="ghost" size="icon" className="rounded-full" onClick={handlePreviousPeriod}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <div className="flex-1 text-center text-sm font-medium">
                    {currentView === 'day'
                      ? selectedDate.toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' })
                      : currentView === 'week'
                        ? 'Week view'
                        : selectedDate.toLocaleString('default', { month: 'long', year: 'numeric' })}
                  </div>
                  <Button variant="ghost" size="icon" className="rounded-full" onClick={handleNextPeriod}>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>

                <div className="flex items-center justify-end">
                  <Button
                    size="icon"
                    variant="outline"
                    className="h-8 w-8 rounded-full"
                    onClick={() => setCalendarsSheetOpen(true)}
                    aria-label="Open shared calendars"
                    title="Shared calendars"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* Desktop: the greeting, period, and view controls live in the top
                app bar instead of three rows above the grid. */}
            {!isMobileViewport && (
              <NavbarPortal>
                <DashboardToolbar
                  greetingName={resolveUserGreetingName(user)}
                  // The horizontal pager has no scrolled-to month; the selected date is the month shown.
                  periodLabel={calendarPeriodLabel(currentView, selectedDate, scrollDirection === 'horizontal' ? selectedDate : visibleMonth)}
                  onPrevious={handlePreviousPeriod}
                  onNext={handleNextPeriod}
                  view={currentView}
                  onViewChange={setCurrentView}
                  needsReviewCount={needsReviewCount}
                  onOpenReview={handleOpenReviewPanel}
                  onOpenCalendars={() => setCalendarsSheetOpen(true)}
                  eventsSidebarOpen={rightSidebarOpen}
                  onToggleEventsSidebar={toggleEventsSidebar}
                />
              </NavbarPortal>
            )}
            {eventsLoadError && (
              <p className="hidden text-xs text-destructive lg:block">{eventsLoadError}</p>
            )}
          </div>
          <div
            ref={calendarZoomSurfaceRef}
            className="flex-1 min-h-0 overflow-hidden px-0 md:px-6"
            data-month-layout={currentView === 'month' ? monthLayoutMode : undefined}
          >
            <span className="sr-only" aria-live="polite">
              {currentView === 'month' ? `${monthLayoutMode} month layout` : ''}
            </span>
            {isMobileViewport ? (
              <div
                ref={mobileCalendarSurfaceRef}
                className="relative h-full overflow-auto overscroll-contain pb-28"
                style={{ touchAction: 'pan-x pan-y' }}
                onTouchStart={(e) => {
                  if (e.touches.length !== 2) return
                  if (e.cancelable) e.preventDefault()
                  const startDistance = touchDistance(e.touches)
                  if (startDistance <= 0) return

                  const surface = e.currentTarget
                  const rect = surface.getBoundingClientRect()
                  const midpoint = touchMidpoint(e.touches)
                  const localX = midpoint.x - rect.left
                  const localY = midpoint.y - rect.top
                  const startValue = currentView === 'month'
                    ? monthZoom
                    : currentView === 'week'
                      ? weekSlotHeight
                      : daySlotHeight
                  const horizontalScale = currentView === 'month' && monthLayoutMode === 'comfortable'
                    ? Math.max(1, monthZoom)
                    : 1

                  pinchStateRef.current = {
                    view: currentView,
                    startDistance,
                    startValue,
                    horizontalContentPoint: (surface.scrollLeft + localX) / horizontalScale,
                    verticalContentRatio: surface.scrollHeight > 0
                      ? (surface.scrollTop + localY) / surface.scrollHeight
                      : 0,
                  }
                }}
                onTouchMove={(e) => {
                  const pinch = pinchStateRef.current
                  if (!pinch || e.touches.length !== 2) return
                  if (e.cancelable) e.preventDefault()

                  const currentDistance = touchDistance(e.touches)
                  const [minimum, maximum] = pinch.view === 'month'
                    ? [MIN_MONTH_ZOOM, MAX_MONTH_ZOOM]
                    : pinch.view === 'week'
                      ? [MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT]
                      : [MIN_DAY_SLOT_HEIGHT, MAX_DAY_SLOT_HEIGHT]
                  const nextValue = zoomFromPinch(
                    pinch.startValue,
                    pinch.startDistance,
                    currentDistance,
                    minimum,
                    maximum,
                  )
                  applyPinchZoom(pinch.view, nextValue)

                  if (pinch.view === 'month') {
                    const surface = e.currentTarget
                    const rect = surface.getBoundingClientRect()
                    const midpoint = touchMidpoint(e.touches)
                    const localX = midpoint.x - rect.left
                    const localY = midpoint.y - rect.top
                    const horizontalScale = monthLayoutMode === 'comfortable'
                      ? Math.max(1, nextValue)
                      : 1

                    if (pinchScrollFrameRef.current != null) {
                      cancelAnimationFrame(pinchScrollFrameRef.current)
                    }
                    pinchScrollFrameRef.current = requestAnimationFrame(() => {
                      surface.scrollLeft = pinch.horizontalContentPoint * horizontalScale - localX
                      surface.scrollTop = pinch.verticalContentRatio * surface.scrollHeight - localY
                      pinchScrollFrameRef.current = null
                    })
                  }
                }}
                onTouchEnd={(e) => {
                  if (e.touches.length < 2) pinchStateRef.current = null
                }}
                onTouchCancel={() => {
                  pinchStateRef.current = null
                }}
              >
                {/* Horizontal on phones covers month and day. Week already scrolls
                    sideways inside its own 720px grid, and a swipe strip on top
                    of that would fight it. */}
                {currentView === 'month' && scrollDirection === 'horizontal' && (
                  <HorizontalPeriodPager
                    view="month"
                    date={selectedDate}
                    onShift={shiftPeriod}
                    renderPeriod={(monthDate) => (
                      <div className="h-full overflow-y-auto overflow-x-hidden space-y-1" data-page-scroll>
                        <h3 className="px-1 text-base font-semibold sm:text-lg">
                          {monthDate.toLocaleString('default', { month: 'long', year: 'numeric' })}
                        </h3>
                        <MonthView
                          currentDate={monthDate}
                          onDateClick={handleDateClick}
                          onDateDoubleClick={handleDateDoubleClick}
                          onEventClick={handleEventClick}
                          refreshKey={refreshEvents}
                          sharedCalendarIds={visibleSharedCalendarIds}
                          includePersonalCalendar={includePersonalCalendar}
                          layoutMode={monthLayoutMode}
                          zoom={monthZoom}
                        />
                      </div>
                    )}
                  />
                )}

                {currentView === 'month' && scrollDirection !== 'horizontal' && (
                  <>
                    <div className="space-y-5">
                      {mobileMonthFeed.map((monthDate) => (
                        <section key={monthDate.toISOString()} className="space-y-1">
                          <h3 className="px-1 text-base font-semibold sm:text-lg">
                            {monthDate.toLocaleString('default', { month: 'long', year: 'numeric' })}
                          </h3>
                          <MonthView
                            currentDate={monthDate}
                            onDateClick={handleDateClick}
                            onDateDoubleClick={handleDateDoubleClick}
                            onEventClick={handleEventClick}
                            refreshKey={refreshEvents}
      
      
                            sharedCalendarIds={visibleSharedCalendarIds}
                            includePersonalCalendar={includePersonalCalendar}
      
                            layoutMode={monthLayoutMode}
                            zoom={monthZoom}
                            expandWidthOnZoom
                          />
                        </section>
                      ))}
                    </div>
                  </>
                )}

                {currentView === 'week' && (
                  <div className="-mx-4 h-full overflow-x-auto overscroll-x-contain touch-pan-x" style={{ WebkitOverflowScrolling: 'touch' }}>
                    <div className="h-full min-w-[720px] px-4">
                      <WeekView
                        currentDate={selectedDate}
                        onEventClick={handleEventClick}
                        onTimeSlotClick={handleTimeSlotClick}
                        refreshKey={refreshEvents}
                        onEventDeleted={() => setRefreshEvents(prev => prev + 1)}
  
  
                        sharedCalendarIds={visibleSharedCalendarIds}
                        includePersonalCalendar={includePersonalCalendar}
  
                        slotHeight={weekSlotHeight}
                        disableDrag
                      />
                    </div>
                  </div>
                )}

                {currentView === 'day' && scrollDirection === 'horizontal' && (
                  <HorizontalPeriodPager
                    view="day"
                    date={selectedDate}
                    onShift={shiftPeriod}
                    renderPeriod={(dayDate) => (
                      <DayView
                        currentDate={dayDate}
                        onEventClick={handleEventClick}
                        onTimeSlotClick={handleTimeSlotClick}
                        refreshKey={refreshEvents}
                        onEventDeleted={() => setRefreshEvents(prev => prev + 1)}
                        sharedCalendarIds={visibleSharedCalendarIds}
                        includePersonalCalendar={includePersonalCalendar}
                        slotHeight={daySlotHeight}
                        disableDrag
                      />
                    )}
                  />
                )}

                {currentView === 'day' && scrollDirection !== 'horizontal' && (
                  <div className="-mx-4 h-full overflow-x-auto overscroll-x-contain touch-pan-x" style={{ WebkitOverflowScrolling: 'touch' }}>
                    <div className="h-full min-w-[720px] px-4">
                      <DayView
                        currentDate={selectedDate}
                        onEventClick={handleEventClick}
                        onTimeSlotClick={handleTimeSlotClick}
                        refreshKey={refreshEvents}
                        onEventDeleted={() => setRefreshEvents(prev => prev + 1)}
  
  
                        sharedCalendarIds={visibleSharedCalendarIds}
                        includePersonalCalendar={includePersonalCalendar}
  
                        slotHeight={daySlotHeight}
                        disableDrag
                      />
                    </div>
                  </div>
                )}

              </div>
            ) : (
              <div className="flex h-full min-h-0 flex-col gap-4 lg:flex-row lg:gap-6">
                <div className="flex-1 min-w-0 overflow-auto lg:pr-1">
                  <CalendarPeriodSurface
                    direction={scrollDirection}
                    view={currentView}
                    date={selectedDate}
                    onShift={shiftPeriod}
                    renderPeriod={(date) => renderDesktopPeriod(date)}
                    renderVertical={() => (
                      <>
                        {currentView === 'month' && (
                          <MonthScrollView
                            currentDate={selectedDate}
                            onDateClick={handleDateClick}
                            onDateDoubleClick={handleDateDoubleClick}
                            onEventClick={handleEventClick}
                            refreshKey={refreshEvents}
                            sharedCalendarIds={visibleSharedCalendarIds}
                            includePersonalCalendar={includePersonalCalendar}
                            layoutMode={monthLayoutMode}
                            zoom={monthZoom}
                            onVisibleMonthChange={setVisibleMonth}
                          />
                        )}
                        {currentView !== 'month' && (
                          <div className="h-full min-h-0">{renderDesktopPeriod(selectedDate)}</div>
                        )}
                      </>
                    )}
                  />
                </div>

                {rightSidebarOpen && (
                  <div className="relative flex min-h-0 flex-col gap-4 overflow-hidden lg:shrink-0 w-80 border-l border-border pl-4">
                    <div className="flex-1 min-h-0 overflow-auto">
                      <EventsPanel
                        selectedDate={selectedDate}
                        refreshKey={refreshEvents}
                        userId={user.id}
                        sharedCalendarIds={visibleSharedCalendarIds}
                        includePersonalCalendar={includePersonalCalendar}
                        sharedCalendars={writableSharedCalendars}
                        defaultCalendarId={preferredCreateCalendarId}
                        onEventDeleted={() => setRefreshEvents(prev => prev + 1)}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div
        role="toolbar"
        aria-label="Mobile calendar controls"
        data-mobile-dashboard-dock
        className="fixed left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full border bg-background/95 p-1.5 shadow-lg backdrop-blur lg:hidden"
        style={{ bottom: 'max(0.75rem, env(safe-area-inset-bottom, 0.75rem))' }}
      >
        <Button
          type="button"
          size="sm"
          variant="default"
          className="rounded-full min-h-[44px] min-w-[44px] px-3"
          onClick={() => {
            const views: CalendarView[] = ['month', 'week', 'day']
            const idx = views.indexOf(currentView)
            setCurrentView(views[(idx + 1) % views.length])
          }}
        >
          {currentView === 'month' ? 'Week' : currentView === 'week' ? 'Day' : 'Month'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={chatHidden ? 'outline' : 'default'}
          className="rounded-full min-h-[44px] px-3"
          onClick={toggleChatHidden}
          aria-label={chatHidden ? 'Show AI assistant' : 'Hide AI assistant'}
          aria-expanded={!chatHidden}
        >
          <MessageSquare className="mr-1 h-4 w-4" />
          AI
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-full min-h-[44px] px-3"
          onClick={() => setTasksSheetOpen(true)}
        >
          <ListTodo className="mr-1 h-4 w-4" />
          Tasks
        </Button>
      </div>

      {/* ── Fixed floating chat bar & Today's events trigger ── */}
      {chatHidden ? (
          // Desktop-only restore button. On mobile the bottom-nav AI button
          // already reveals the assistant, so this standalone one is redundant.
          !isMobileViewport ? (
          <Button
            type="button"
            onClick={toggleChatHidden}
            title="Show assistant (C)"
            aria-label="Show assistant"
            className={getAssistantRestoreButtonClasses()}
            data-assistant-restore
            style={{
              position: 'fixed',
              left: '50%',
              transform: 'translateX(-50%)',
              ...getAssistantDockPosition(true, isMobileViewport),
            }}
          >
            <RobotFace className="h-4 w-5" />
            Assistant
          </Button>
          ) : null
        ) : (
          <div
            className={getAssistantDockClasses()}
            style={{
              position: 'fixed',
              left: '50%',
              transform: 'translateX(-50%)',
              ...getAssistantDockPosition(false, isMobileViewport),
            }}
          >
            {/* Shown with the desktop shell at lg+ (≥1024px). The mobile-shell
                Tasks sheet already surfaces the day's events below that point. */}
            <Button
              type="button"
              onClick={() => setEventsDrawerOpen(true)}
              className="hidden lg:flex rounded-full shadow-lg bg-background hover:bg-accent border border-border text-foreground px-4 py-2 text-xs font-semibold items-center gap-1.5"
              data-desktop-today-events
            >
              <Calendar className="h-3.5 w-3.5" />
              Today's events
            </Button>
            <div className="w-full relative" data-tour="ai-chat">
              {/* Hide-chat affordance: down arrow centered on the top edge */}
              <button
                type="button"
                onClick={toggleChatHidden}
                title="Hide assistant (C)"
                aria-label="Hide assistant"
                className="absolute -top-3 left-1/2 -translate-x-1/2 z-10 h-6 w-8 rounded-full bg-background border border-border shadow-sm flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
              {/* The intro's ai-chat anchor sits on the wrapper above: a
                  display:contents element has no box for the spotlight to draw. */}
              <AIChat onEventConfirmed={() => setRefreshEvents(prev => prev + 1)} />
            </div>
          </div>
        )}

      <Sheet open={tasksSheetOpen} onOpenChange={setTasksSheetOpen}>
        <SheetContent side="bottom" className="h-[70vh] rounded-t-2xl">
          <div className="mx-auto mt-2 mb-3 h-1.5 w-12 rounded-full bg-muted-foreground/30" />
          <SheetTitle>Tasks and day events</SheetTitle>
          <div className="mt-3 h-[calc(100%-2.5rem)] min-h-0 overflow-auto">
            <EventsPanel
              selectedDate={selectedDate}
              refreshKey={refreshEvents}
              userId={user.id}
              sharedCalendarIds={visibleSharedCalendarIds}
              includePersonalCalendar={includePersonalCalendar}
              sharedCalendars={writableSharedCalendars}
              defaultCalendarId={preferredCreateCalendarId}
              onEventDeleted={() => setRefreshEvents(prev => prev + 1)}
            />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={calendarsSheetOpen} onOpenChange={setCalendarsSheetOpen}>
        <SheetContent side="bottom" className="h-[72vh] rounded-t-2xl">
          <SheetTitle>Shared calendars</SheetTitle>
          <div className="mt-3 h-[calc(100%-2.5rem)] min-h-0 overflow-auto">
            <SharedCalendarsSidebar
              activeCalendarIds={activeSharedCalendarIds}
              onActiveCalendarIdsChange={setActiveSharedCalendarIds}
              onCalendarsChange={setSharedCalendars}
            />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={eventsDrawerOpen} onOpenChange={setEventsDrawerOpen}>
        <SheetContent side="bottom" className="h-[70vh] rounded-t-2xl p-4 flex flex-col">
          <div className="flex items-center justify-between pb-3 border-b mb-3">
            <SheetTitle className="text-sm font-semibold">
              Events — {selectedDate.toLocaleDateString('default', { month: 'long', day: 'numeric', year: 'numeric' })}
            </SheetTitle>
            {pendingConfirmCount > 0 && (
              <button
                onClick={() => { setEventsDrawerOpen(false); handleOpenConfirmPanel() }}
                className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium bg-rose-100 dark:bg-rose-900 text-rose-800 dark:text-rose-200 hover:bg-rose-200 dark:hover:bg-rose-800 transition-colors"
              >
                <ShieldAlert className="h-3 w-3" />
                {pendingConfirmCount}
              </button>
            )}
          </div>
          <div className="flex-1 overflow-auto">
            <EventsPanel
              selectedDate={selectedDate}
              refreshKey={refreshEvents}
              userId={user.id}
              sharedCalendarIds={visibleSharedCalendarIds}
              includePersonalCalendar={includePersonalCalendar}
              sharedCalendars={writableSharedCalendars}
              defaultCalendarId={preferredCreateCalendarId}
              onEventDeleted={() => setRefreshEvents(prev => prev + 1)}
            />
          </div>
        </SheetContent>
      </Sheet>

      {isEventDialogOpen && (
        <NewEventModal
          isOpen={isEventDialogOpen}
          onClose={() => {
            setIsEventDialogOpen(false)
            setEditingEvent(null)
          }}
          onSave={handleEventSave}
          onUpdate={handleEventUpdate}
          onDelete={handleEventDelete}
          onDelegate={handleDelegate}
          onInviteToEvent={handleInviteToEvent}
          defaultDate={newEventDate || undefined}
          userId={user.id}
          mode={editingEvent ? 'edit' : 'create'}
          initialEvent={editingEvent}
          readOnly={editingEvent?.is_read_only === true}
          calendarOptions={writableSharedCalendars}
          defaultCalendarId={preferredCreateCalendarId}
        />
      )}

      {externalEventDetail && (
        <EventDetailsDialog
          isOpen={!!externalEventDetail}
          onClose={() => setExternalEventDetail(null)}
          event={externalEventDetail}
        />
      )}

      <KeyboardShortcutsHelp isOpen={shortcutsHelpOpen} onClose={() => setShortcutsHelpOpen(false)} />

      {reviewPanelOpen && (
        <div className="fixed inset-0 z-40 flex justify-end" onClick={() => setReviewPanelOpen(false)}>
          <div
            className="relative w-full max-w-md h-full bg-background border-l border-border shadow-xl flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-border">
              <div>
                <h2 className="font-semibold text-sm">Review Changes</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  These events changed in their source calendar
                </p>
              </div>
              <button
                onClick={() => setReviewPanelOpen(false)}
                className="text-muted-foreground hover:text-foreground p-1 rounded"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {reviewItems.length === 0 && (
                <p className="text-sm text-muted-foreground text-center mt-8">
                  No items to review.
                </p>
              )}
              {reviewItems.map(item => (
                <div
                  key={item.id}
                  className="border border-amber-200 dark:border-amber-800 rounded-lg p-3 space-y-2 bg-amber-50/40 dark:bg-amber-950/30"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-sm font-medium truncate">{item.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(item.start_time).toLocaleString(undefined, {
                          weekday: 'short', month: 'short', day: 'numeric',
                          hour: '2-digit', minute: '2-digit',
                        })}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button
                      size="sm"
                      className="h-7 gap-1 text-xs"
                      disabled={resolvingId === item.id}
                      onClick={() => handleResolve(item.id, 'accept')}
                    >
                      <Check className="h-3 w-3" />
                      Accept changes
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={resolvingId === item.id}
                      onClick={() => handleResolve(item.id, 'dismiss')}
                    >
                      Keep mine
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {confirmPanelOpen && (
        <div className="fixed inset-0 z-40 flex justify-end" onClick={() => setConfirmPanelOpen(false)}>
          <div
            className="relative w-full max-w-md h-full bg-background border-l border-border shadow-xl flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-border">
              <div>
                <h2 className="font-semibold text-sm">Pending Confirmations</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  High-risk automation steps require explicit approval
                </p>
              </div>
              <button
                onClick={() => setConfirmPanelOpen(false)}
                className="text-muted-foreground hover:text-foreground p-1 rounded"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 border-b border-border space-y-2">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant={confirmRiskFilter === 'ALL' ? 'default' : 'outline'}
                  className="h-7 text-xs px-2"
                  onClick={() => {
                    setConfirmRiskFilter('ALL')
                    void fetchConfirmItems('ALL')
                  }}
                >
                  All
                </Button>
                <Button
                  size="sm"
                  variant={confirmRiskFilter === 'HIGH' ? 'default' : 'outline'}
                  className="h-7 text-xs px-2"
                  onClick={() => {
                    setConfirmRiskFilter('HIGH')
                    void fetchConfirmItems('HIGH')
                  }}
                >
                  HIGH only ({pendingHighCount})
                </Button>
                <Button
                  size="sm"
                  variant={confirmRiskFilter === 'IRREVERSIBLE' ? 'default' : 'outline'}
                  className="h-7 text-xs px-2"
                  onClick={() => {
                    setConfirmRiskFilter('IRREVERSIBLE')
                    void fetchConfirmItems('IRREVERSIBLE')
                  }}
                >
                  IRREVERSIBLE only ({pendingIrreversibleCount})
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={bulkApprovingRisk !== null}
                  onClick={() => handleBulkApprove('LOW')}
                >
                  {bulkApprovingRisk === 'LOW' ? 'Approving LOW…' : 'Approve all LOW'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={bulkApprovingRisk !== null}
                  onClick={() => handleBulkApprove('HIGH')}
                >
                  {bulkApprovingRisk === 'HIGH' ? 'Approving HIGH…' : 'Approve all HIGH'}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Bulk approval requires typing a guardrail phrase and is limited to 25 steps per request.
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {confirmItems.length === 0 && (
                <p className="text-sm text-muted-foreground text-center mt-8">
                  No pending confirmations.
                </p>
              )}
              {confirmItems.map(item => (
                <div
                  key={item.step_id}
                  className="border border-rose-200 dark:border-rose-800 rounded-lg p-3 space-y-2 bg-rose-50/40 dark:bg-rose-950/30"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-medium truncate">{item.automation_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.contract_type} · {item.risk_level}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Step {item.step_order} · {new Date(item.created_at).toLocaleString()}
                    </p>
                  </div>
                  <pre className="text-[10px] leading-relaxed whitespace-pre-wrap break-all rounded bg-muted p-2 max-h-24 overflow-y-auto">
                    {JSON.stringify(item.payload, null, 2)}
                  </pre>
                  <div className="flex gap-2 pt-1">
                    <Button
                      size="sm"
                      className="h-7 gap-1 text-xs"
                      disabled={confirmingStepId === item.step_id}
                      onClick={() => handleConfirmAction(item.step_id, 'approve')}
                    >
                      <Check className="h-3 w-3" />
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={confirmingStepId === item.step_id}
                      onClick={() => handleConfirmAction(item.step_id, 'reject')}
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export const dynamic = 'force-dynamic'

export default function DashboardPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center h-screen">
        <Skeleton className="h-8 w-8 rounded-full" />
      </div>
    }>
      <DashboardContent />
    </Suspense>
  );
}
