'use client'

import { useEffect, useRef, useState } from 'react'
import { decideCompanionPoll, type CompanionPollResult } from './companionPoll'
import { InsightModePicker, useInsightMode } from './InsightModePicker'
import { findCompanionMeeting, readCompanionInsights, readCompanionTranscript, type CompanionInsights, type CompanionSegment } from '@/lib/meetings/companionInsights'
import { mergeTranscriptSegments, TranscriptCursor } from '@/lib/meetings/liveTranscriptSync'
import { useRecording } from './RecordingProvider'
import { useCompanionRecordingRequest, type CompanionRecordingRequest } from './companionRecordingRequest'

import { EventCountdown } from '../notifications/EventCountdown'
import { foregroundNotificationsMuted } from '@/lib/notifications/preferences'
import { companionAgendaList, nextTimedEvent } from '../../../lib/calendar/nextTimedEvent'
import { inPrepNudgeWindow, prepNudgeText, selectPrepEvents, type PrepEvent } from '../../../lib/companion/prepCards'
import { CompanionAgenda, CompanionChat, type AgendaItem, type CompanionAskRequest } from '../companion/CompanionChat'
import { recordingInputFor } from '../companion/chatState'
import { loadPrep, prepNudgeRetry, releasePrepNudge } from '../companion/prepClient'
import { CompanionCalendars } from '../companion/CompanionCalendars'
import { CompanionDecks } from '../companion/CompanionDecks'
import { RobotStudySession, type RobotStudyCard } from '../../../lib/study/robotStudy'
import { pickStudyBubble, rememberStudyBubble, studyBubbleDue, studyBubbleText } from '../../../lib/study/studyBubble'
import { studyCardsPath, type StudyDeckDto } from '../../../lib/study/studySession'
import { calendarSelected, companionCalendarKey } from '../../../lib/companion/calendars'
import { eventEmoji } from '../../../lib/calendar/eventEmoji'
import { stripProviderPrefix, type UnifiedEventsResponse } from '../../../lib/calendar/unifiedEventMapper'

type NextEvent = { title: string; starts: number }
type ReminderCard = { kind: 'event' | 'task' | 'prep' | 'deck'; id: string; title: string; starts: number }
type Reminder = { id: string; text: string; card?: ReminderCard }
type Companion = {
  macCountdown?: boolean
  speaking(active: boolean): void
  caption(text: string): void
  state(value: { enabled: boolean; recording?: boolean; busy?: boolean; observingRecording?: boolean; nextEvent?: NextEvent | null }): void
  bubble(kind: 'insight' | 'reminder' | 'status' | 'study', text: string, card?: ReminderCard): void
  onReminderOpen?(fn: (card: ReminderCard) => void): () => void
  record?(requestId: string): void
  hide?(): void
  openModels?(): void
  /** CMP-008: the panel sizes its window to its content. */
  resize?(height: number): void
  /** CMP-023: keep the panel open while the chat's file picker has focus. */
  holdOpen?(active: boolean): void
  /** CMP-008/010: the robot menu's "Settings…" and a clicked prep bubble. */
  onView?(fn: (view: string, id?: string) => void): () => void
  onAction(fn: (action: string, text?: string) => void): () => void
  /** STD-007: flashcards on the robot. */
  studyCard?(card: RobotStudyCard): void
  onStudy?(fn: (action: string, flipped?: boolean, index?: number) => void): () => void
  requestRecording?(request: CompanionRecordingRequest): void
}

export function DesktopCompanion({ userId }: { userId: string }) {
  const picker = useInsightMode()
  const { mode } = picker
  const bridge = (globalThis as { scholarcal?: { companion?: Companion } }).scholarcal?.companion
  const { captions, startRecording, stopRecording, discardRecording, working, isRecording, snapshot, captureSystemAudio, setCaptureSystemAudio } = useRecording()
  const [enabled, setEnabled] = useState(false)
  const [upcoming, setUpcoming] = useState<{ userId: string; event: NextEvent } | null>(null)
  const [agenda, setAgenda] = useState<{ userId: string; items: AgendaItem[] } | null>(null)
  const [view, setView] = useState<'main' | 'settings' | 'calendars' | 'decks'>('main')
  const [openDeck, setOpenDeck] = useState<{ id?: string; request: number }>({ request: 0 })
  // CMP-014: the calendars unticked for the companion (null = show all).
  const [hiddenCalendars, setHiddenCalendars] = useState<string[] | null>(null)
  const calendarKey = hiddenCalendars ? hiddenCalendars.join('\n') : ''
  const [openPrep, setOpenPrep] = useState<{ id: string; at: number } | null>(null)
  const [capabilities, setCapabilities] = useState<{ prep: boolean }>({ prep: false })
  const root = useRef<HTMLElement | null>(null)
  const pendingRecord = useRef<{ id: string; title: string } | null>(null)
  const [status, setStatus] = useState('Connecting to ScholarCal…')
  const [openedReminder, setOpenedReminder] = useState<ReminderCard | null>(null)
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [recordingRequest, setRecordingRequest] = useState<CompanionRecordingRequest | null>(null)

  const [browserMeeting, setBrowserMeeting] = useState<string | null>(null)
  const [liveInsights, setLiveInsights] = useState<{ meetingId: string; insights: CompanionInsights } | null>(null)
  const [recordedTranscript, setRecordedTranscript] = useState<{ meetingId: string; segments: CompanionSegment[] } | null>(null)
  const meetingId = isRecording ? snapshot.meetingId : browserMeeting
  const [askRequest, setAskRequest] = useState<CompanionAskRequest | null>(null)
  const [chatOpen, setChatOpen] = useState(false)
  function askAbout(question: string) {
    setChatOpen(true)
    setAskRequest((previous) => ({ id: (previous?.id ?? 0) + 1, question }))
  }

  useEffect(() => {
    if (!bridge || !enabled || isRecording || working) {
      setBrowserMeeting(null)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      try {
        const id = await findCompanionMeeting(signal)
        if (!signal.aborted) setBrowserMeeting(id)
      } catch { /* Keep the current meeting on a temporary request failure. */ }
      finally { if (!signal.aborted) timer = setTimeout(check, 20_000) }
    }
    void check()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [bridge, enabled, isRecording, working])


  useEffect(() => {
    if (!bridge) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    async function poll() {
      let result: CompanionPollResult = { kind: 'network' }
      let data: { userId?: unknown; reminders?: Reminder[]; recordingRequest?: CompanionRecordingRequest; capabilities?: { prep?: boolean }; hidden_calendar_ids?: string[] | null } | null = null
      try {
        const res = await fetch('/api/companion', { signal: controller.signal, cache: 'no-store' })
        data = res.ok ? await res.json() : null
        result = res.ok ? { kind: 'ok', userId: data?.userId } : { kind: 'http', status: res.status }
      } catch { /* A network error is transient; keep the current state. */ }
      if (controller.signal.aborted) return
      const decision = decideCompanionPoll(result, userId, failures)
      failures = decision.failures
      setStatus(decision.status)
      if (decision.enabled !== undefined) {
        setEnabled(decision.enabled)
        setReminders(decision.enabled ? data?.reminders ?? [] : [])
        setRecordingRequest(decision.enabled ? data?.recordingRequest ?? null : null)
        setCapabilities({ prep: decision.enabled === true && data?.capabilities?.prep === true })
        if (decision.enabled) setHiddenCalendars((current) => {
          const next = Array.isArray(data?.hidden_calendar_ids) && data!.hidden_calendar_ids.length ? data!.hidden_calendar_ids : null
          return (current ? current.join('\n') : '') === (next ? next.join('\n') : '') ? current : next
        })
      }
      timer = setTimeout(poll, decision.delayMs)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer); bridge.state({ enabled: false }) }
  }, [bridge, userId])

  useEffect(() => {
    if (!bridge || !enabled) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let loading = false
    async function refresh() {
      if (loading) return
      loading = true
      clearTimeout(timer)
      let delay = 4 * 60_000
      try {
        const now = Date.now()
        const query = new URLSearchParams({
          start: new Date(now - 12 * 3600_000).toISOString(), end: new Date(now + 4 * 24 * 3600_000).toISOString(),
        })
        const res = await fetch('/api/unified/events?' + query, { signal: controller.signal, cache: 'no-store' })
        if (!res.ok) throw new Error('Calendar unavailable')
        const data: UnifiedEventsResponse = await res.json()
        // CMP-014: not the calendars unticked in Settings → Calendars….
        const hidden = calendarKey === '' ? null : calendarKey.split('\n').filter(Boolean)
        const events = (data.events ?? []).filter((item) => calendarSelected(companionCalendarKey(item), hidden))
        const next = nextTimedEvent(events, Date.now())
        if (controller.signal.aborted) return
        const event = next && { title: stripProviderPrefix(next.title), starts: Date.parse(next.start_time) }
        setUpcoming(event ? { userId, event } : null)
        // CMP-010: exams, meetings and classes in the next day get a Prep expander.
        const asPrep = (item: (typeof events)[number]): PrepEvent => ({
          id: item.id, title: stripProviderPrefix(item.title), start_time: item.start_time, end_time: item.end_time,
          all_day: item.all_day, status: item.status, tags: item.tags, source_type_label: item.source_type_label,
          course_context_code: item.course_context_code, course_name: item.course_name, conference_link: item.conference_link,
        })
        const prepFor = new Map(selectPrepEvents(events.map(asPrep), Date.now()).map(({ event: prep, kind }) => [prep.id, { event: prep, kind }]))
        const items = companionAgendaList(events, Date.now()).map((item): AgendaItem => ({
          id: item.id, title: stripProviderPrefix(item.title), starts: Date.parse(item.start_time),
          ends: Date.parse(item.end_time), prep: prepFor.get(item.id) ?? null,
          emoji: eventEmoji({ title: item.title, description: item.description, type: item.source_type_label }),
        }))
        setAgenda({ userId, items })
        const current = items.find((item) => item.starts <= Date.now() && (item.ends ?? 0) > Date.now())
        if (current?.ends) delay = Math.min(delay, Math.max(1000, current.ends - Date.now() + 100))
        if (event) delay = Math.min(delay, Math.max(1000, event.starts - Date.now() + 100))
      } catch {
        if (!controller.signal.aborted) { setUpcoming(null); setAgenda(null) }
      } finally {
        loading = false
        if (!controller.signal.aborted) timer = setTimeout(refresh, delay)
      }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('eventsUpdated', refresh)
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('eventsUpdated', refresh)
    }
  }, [bridge, enabled, userId, calendarKey])

  useEffect(() => {
    setOpenedReminder(null)
    if (enabled) return bridge?.onReminderOpen?.(setOpenedReminder)
  }, [enabled, bridge, userId])

  // The robot menu and reminder bubbles can open a specific panel view.
  useEffect(() => {
    const off = bridge?.onView?.((next, id) => {
      if (next === 'decks') {
        setOpenDeck((previous) => ({ id, request: previous.request + 1 }))
        setView('decks')
      } else if (next === 'settings') setView('settings')
      else if (next === 'prep' && id) { setView('main'); setOpenPrep({ id, at: Date.now() }) }
      else setView('main')
    })
    // The panel closes on blur; it reopens on the agenda, not on Settings.
    const backToAgenda = () => setView('main')
    window.addEventListener('blur', backToAgenda)
    return () => { off?.(); window.removeEventListener('blur', backToAgenda) }
  }, [bridge])

  // CMP-008: the window is exactly as tall as the panel.
  useEffect(() => {
    const element = root.current
    if (!bridge?.resize || !element || typeof ResizeObserver === 'undefined') return
    const report = () => bridge.resize?.(Math.ceil(element.getBoundingClientRect().height))
    const observer = new ResizeObserver(report)
    observer.observe(element)
    report()
    return () => observer.disconnect()
  }, [bridge])

  // A recording keeps its tray controls even if the account check fails, so it
  // can always be stopped, saved or explicitly discarded.
  const active = enabled || isRecording || working
  const nextEvent = enabled && upcoming?.userId === userId ? upcoming.event : null
  useEffect(() => {
    bridge?.state({ enabled: active, recording: isRecording, busy: working, nextEvent, observingRecording: Boolean(enabled && browserMeeting) })
  }, [bridge, active, isRecording, working, nextEvent, enabled, browserMeeting])
  // After the tray-state effect, so the desktop app has its tray first.
  useCompanionRecordingRequest({ bridge, request: recordingRequest, enabled, isRecording, working, startRecording })

  useEffect(() => {
    if (!bridge || !enabled || working || isRecording) return
    const storageKey = 'companion.reminders.' + userId
    let seen: string[] = []
    try { seen = JSON.parse(localStorage.getItem(storageKey) || '[]') } catch {}
    function deliver() {
      const item = reminders.find(r => !seen.includes(r.id))
      if (!item) return
      seen = [...seen.slice(-199), item.id]
      try { localStorage.setItem(storageKey, JSON.stringify(seen)) } catch {}
      bridge!.bubble('reminder', item.text, item.card?.kind !== 'deck' && foregroundNotificationsMuted() ? undefined : item.card)
    }
    deliver()
    const timer = setInterval(deliver, 9000)
    return () => clearInterval(timer)
  }, [bridge, enabled, working, isRecording, reminders, userId])

  // STD-007: now and then the robot says a short note from the owner's notes
  // in its speech bubble. Off when study reminders are off; never while recording.
  const [studyStartedAt] = useState(() => Date.now())
  useEffect(() => {
    if (!bridge || !enabled || working || isRecording) return
    const storageKey = 'companion.study-bubble.' + userId
    const controller = new AbortController()
    let checking = false
    async function pop() {
      if (checking) return
      let saved: { at: number | null; recent: string[] } = { at: null, recent: [] }
      try { saved = { at: null, recent: [], ...JSON.parse(localStorage.getItem(storageKey) || '{}') } } catch {}
      const now = Date.now()
      if (!studyBubbleDue({ now, lastShownAt: saved.at, startedAt: studyStartedAt })) return
      checking = true
      try {
        const prefs = await fetch('/api/study/nudges', { credentials: 'include', signal: controller.signal }).then((r) => r.ok ? r.json() : null).catch(() => null)
        if (prefs?.preferences?.enabled === false) return
        const load = (mode: 'due' | 'all') => fetch(studyCardsPath({ mode }), { credentials: 'include', signal: controller.signal })
          .then((r) => r.ok ? r.json() as Promise<StudyDeckDto> : null).catch(() => null)
        // Due and new cards from every note first (the server ranks them before
        // its limit), so an older due card is not lost behind newer notes.
        const queue = (await load('due'))?.cards ?? []
        const cards = queue.length > 0 ? queue : (await load('all'))?.cards ?? []
        const card = pickStudyBubble(cards, saved.recent, Math.floor(now / 60_000))
        if (!card || controller.signal.aborted) return
        try { localStorage.setItem(storageKey, JSON.stringify({ at: now, recent: rememberStudyBubble(saved.recent, card.key) })) } catch {}
        bridge!.bubble('study', studyBubbleText(card))
      } finally { checking = false }
    }
    void pop()
    const timer = setInterval(() => void pop(), 60_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [bridge, enabled, working, isRecording, userId, studyStartedAt])

  // STD-007: "Study flashcards" in the robot's menu: the robot points at a
  // card; click flips it, right-click shows the next one. No panel opens.
  useEffect(() => {
    if (!bridge?.onStudy || !bridge.studyCard) return
    const send = bridge.studyCard
    const study = new RobotStudySession({
      load: async () => {
        const response = await fetch(studyCardsPath({ mode: 'due' }), { credentials: 'include', cache: 'no-store' })
        if (!response.ok) throw new Error('Could not load flashcards')
        return ((await response.json()) as StudyDeckDto).cards ?? []
      },
      save: async (card, grade) => {
        const response = await fetch('/api/study/cards/review', {
          method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ card_key: card.key, note_id: card.noteId, grade }),
        })
        if (!response.ok) throw new Error('Could not save the review')
      },
    }, (card) => send(card))
    const off = bridge.onStudy((action, flipped, index) => {
      if (action === 'start') void study.start()
      else if (action === 'next') study.next(flipped === true, typeof index === 'number' ? index : undefined)
      else if (action === 'stop') study.stop()
    })
    return () => { study.stop(); off() }
  }, [bridge])

  // CMP-010: 30–60 minutes before an event with cards, a bubble above the
  // robot's head offers them once ("Exam in 45 min — 3 quick cards").
  const agendaItems = enabled && agenda?.userId === userId ? agenda.items : null
  useEffect(() => {
    if (!bridge || !capabilities.prep || !agendaItems || working || isRecording) return
    const storageKey = 'companion.prep-nudged.' + userId
    const controller = new AbortController()
    async function nudge() {
      let nudged: string[] = []
      try { nudged = JSON.parse(localStorage.getItem(storageKey) || '[]') } catch {}
      const now = Date.now()
      const due = agendaItems!.find((item) => item.prep && inPrepNudgeWindow(item.starts, now) && !nudged.includes(item.id + '|' + item.starts))
      if (!due?.prep) return
      const key = due.id + '|' + due.starts
      try { localStorage.setItem(storageKey, JSON.stringify([...nudged.slice(-99), key])) } catch {}
      const state = await loadPrep(userId, due.prep.event, controller.signal)
      // A failed or interrupted request is retried on the next minute's check.
      if (controller.signal.aborted || prepNudgeRetry(state)) {
        try { localStorage.setItem(storageKey, JSON.stringify(releasePrepNudge(JSON.parse(localStorage.getItem(storageKey) || '[]'), key))) } catch {}
        return
      }
      if (state.status !== 'cards') return
      bridge!.bubble('reminder', prepNudgeText(due.prep.event, due.prep.kind, state.cards.length, Date.now()),
        { kind: 'prep', id: due.id, title: due.title, starts: due.starts })
    }
    void nudge()
    const timer = setInterval(() => void nudge(), 60_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [bridge, capabilities.prep, agendaItems, working, isRecording, userId])

  useEffect(() => {
    if (!bridge || !active) return
    let pending: AbortController | undefined
    let audio: HTMLAudioElement | undefined
    let url: string | undefined
    let starting = false
    function silence() {
      pending?.abort()
      if (audio) {
        audio.pause()
        audio = undefined
        bridge?.speaking?.(false)
      }
      if (url) URL.revokeObjectURL(url)
      url = undefined
    }
    const off = bridge.onAction(async (action, text) => {
      if (action === 'silence') return silence()
      if (working || starting) return
      if (action === 'discard') return void discardRecording()
      if (action === 'stop' && isRecording) return void stopRecording()
      if (action === 'record' && !isRecording) {
        starting = true
        // CMP-008: a panel request names its event; a tray request starts untitled.
        const pending = pendingRecord.current
        pendingRecord.current = null
        const input = recordingInputFor(pending, text)
        try {
          if (!await startRecording(input)) bridge.bubble('status', 'Recording could not start. Open the companion for details.')
        } finally { starting = false }
      }
      if (action !== 'speak' || !text || isRecording) return
      silence()
      const request = new AbortController()
      pending = request
      try {
        const res = await fetch('/api/voice/speak', { method: 'POST', signal: request.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companion: true, text: 'A little nudge. ' + text }) })
        if (!res.ok) return
        const blob = await res.blob()
        if (request.signal.aborted) return
        url = URL.createObjectURL(blob)
        audio = new Audio(url)
        const player = audio
        const showSpeech = (active: boolean) => {
          if (audio === player && !request.signal.aborted) bridge.speaking?.(active)
        }
        player.onplaying = () => showSpeech(true)
        player.onwaiting = player.onpause = () => showSpeech(false)
        player.onended = player.onerror = () => { if (audio === player) silence() }
        await player.play()
      } catch { if (!request.signal.aborted) silence() }
    })
    return () => { off(); silence() }
  }, [bridge, active, working, isRecording, startRecording, stopRecording, discardRecording])

  const caption = captions.notice || captions.partial || captions.committed[captions.committed.length - 1] || ''
  useEffect(() => {
    if (enabled && isRecording) bridge?.caption(caption)
  }, [bridge, enabled, isRecording, caption])

  useEffect(() => {
    setLiveInsights(null)
    setRecordedTranscript(null)
    if (!bridge || !enabled || !meetingId) return
    const controller = new AbortController()
    const { signal } = controller
    const cursor = new TranscriptCursor()
    let saved: CompanionSegment[] = []
    let pending: CompanionSegment[] = []
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const segments = await readCompanionTranscript(meetingId!, cursor.afterIndex() ?? -1, signal)
        if (signal.aborted) return
        cursor.observe(segments.map(segment => segment.segment_index))
        const merged = mergeTranscriptSegments(saved, segments)
        if (merged !== saved) {
          const prior = new Map(saved.map(segment => [segment.segment_index, segment.text]))
          const changed = segments.filter(segment => prior.get(segment.segment_index) !== segment.text)
          pending = mergeTranscriptSegments(pending, changed).slice(-24)
          saved = merged
          setRecordedTranscript({ meetingId: meetingId!, segments: saved })
        }
        if (!pending.length) return
        const insights = await readCompanionInsights(meetingId!, pending, mode, signal)
        if (!insights || signal.aborted) return
        pending = []
        setLiveInsights({ meetingId: meetingId!, insights })
        const text = (mode === 'lecture' || mode === 'business' ? insights.topics[0] : insights.action_items[0])
          || insights.topics[0] || insights.questions[0] || insights.action_items[0]
        if (text) bridge!.bubble('insight', text)
      } catch { /* Retry on the next transcript poll. */ }
      finally { if (!signal.aborted) timer = setTimeout(read, 35_000) }
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [bridge, enabled, meetingId, mode])
  useEffect(() => {
    if (!bridge?.hide) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') bridge.hide?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bridge])

  function recordEvent(item: AgendaItem) {
    if (!bridge?.record || isRecording || working) return
    const id = 'rec-' + Math.random().toString(36).slice(2, 12)
    pendingRecord.current = { id, title: item.title }
    bridge.record(id)
  }

  const savedLines = recordedTranscript?.meetingId === meetingId ? recordedTranscript?.segments.map(segment => segment.text) ?? [] : []
  const hasLiveText = isRecording && !captions.notice && (captions.partial || captions.committed.length > 0)
  const transcriptPanel = meetingId && <CompanionTranscript key={meetingId}
    lines={hasLiveText ? captions.committed : savedLines}
    partial={hasLiveText ? captions.partial : ''}
    notice={isRecording ? snapshot.captureWarning || captions.notice : undefined}
  />
  const insights = enabled && liveInsights?.meetingId === meetingId ? liveInsights?.insights : null
  const insightPanel = insights && Object.values(insights).some(items => items.length > 0) && <section aria-label="Live insights" className="max-h-44 space-y-2 overflow-y-auto border-t px-3 py-2">
    {([['Topics', insights.topics], ['Questions', insights.questions], ['Action items', insights.action_items]] as const)
      .map(([label, items]) => items.length > 0 && <div key={label}>
        <h3 className="text-xs font-semibold text-muted-foreground">{label}</h3>
        {label === 'Questions' && enabled
          // CMP-019: questions are prompts to ask, so they look and act like buttons.
          ? <ul className="space-y-1 text-xs">{items.map(item => <li key={item}>
            <button type="button" onClick={() => askAbout(item)} title="Ask ScholarCal"
              className="w-full rounded-md border border-primary/30 bg-primary/5 px-2 py-1 text-left text-primary transition-colors hover:border-primary/60 hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {item} <span aria-hidden="true">→</span>
            </button>
          </li>)}</ul>
          : <ul className="list-disc pl-4 text-xs">{items.map(item => <li key={item}>{item}</li>)}</ul>}
      </div>)}
  </section>
  if (!bridge) return <p className="p-4">Open ScholarCal Companion on your computer to use its tray controls.</p>
  const settings = <div className="space-y-2 px-3 py-2.5 text-[13px]">
    <InsightModePicker {...picker} />
    <label className="flex items-center gap-2"><input type="checkbox" checked={captureSystemAudio}
      disabled={isRecording || working} onChange={e => setCaptureSystemAudio(e.target.checked)} />
      Include computer audio when available</label>
    <p className="text-[11px] text-muted-foreground">{status}</p>
    <div className="flex gap-3">
      <button type="button" className="text-[12px] font-medium text-primary" onClick={() => setView('calendars')}>Calendars…</button>
      {bridge.openModels && <button type="button" className="text-[12px] font-medium text-primary" onClick={() => bridge.openModels?.()}>Models…</button>}
      <button type="button" className="text-[12px] font-medium text-primary" onClick={() => setView('main')}>Done</button>
    </div>
  </div>
  return <section ref={root} className="flex flex-col">
    {view === 'main' && transcriptPanel}
    {view === 'main' && insightPanel}
    {view === 'calendars' ? <CompanionCalendars onSaved={setHiddenCalendars} onDone={() => setView('settings')} />
      : view === 'settings' ? settings : isRecording ? <div className="px-3 py-2 text-[13px]">
      <button className="rounded-full border px-3 py-0.5 text-[12px]" disabled={working} onClick={() => void stopRecording()}>
        {snapshot.phase === 'needs_retry' ? 'Retry save' : 'Stop recording'}
      </button>
    </div> : enabled ? <>
      {view === 'decks' ? <CompanionDecks key={openDeck.request} userId={userId} initialDeckId={openDeck.id}
        onBack={() => setView('main')} /> : <>
        {openedReminder && <div className="space-y-1 px-2.5 pt-2">
          <EventCountdown title={openedReminder.title} starts={openedReminder.starts}
            kind={openedReminder.kind === 'task' ? 'task' : 'event'} />
          {openedReminder.kind === 'event' && <a className="text-[11px] underline" target="_blank" rel="noreferrer"
            href={'/dashboard?event=' + encodeURIComponent(openedReminder.id)}>Open calendar event</a>}
        </div>}
        <CompanionAgenda items={agendaItems ?? []} userId={userId} openPrep={openPrep} prepAllowed={capabilities.prep}
          canRecord={Boolean(bridge.record) && !working} onRecord={recordEvent} />
        <div className="border-t px-3 py-2">
          <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => {
            setOpenDeck((previous) => ({ request: previous.request + 1 }))
            setView('decks')
          }}>Flashcard decks</button>
        </div>
      </>}
    </> : <p role="status" className="px-3 py-2.5 text-[13px] text-muted-foreground">{status}</p>}
    {/* CMP-017: Ask ScholarCal collapses on its own, below the agenda or the live transcript. */}
    {enabled && view === 'main' && <details className="border-t" open={chatOpen}
      onToggle={(event) => setChatOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer px-3 py-2 text-xs font-medium">Ask ScholarCal</summary>
      <CompanionChat request={askRequest} autoFocus={chatOpen} onPickingFile={bridge.holdOpen ? (active) => bridge.holdOpen?.(active) : undefined}
        onRequestTaken={(id) => setAskRequest((current) => (current?.id === id ? { id, question: '' } : current))} />
    </details>}
  </section>
}

function CompanionTranscript({ lines, partial, notice }: { lines: string[]; partial: string; notice?: string | null }) {
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [lines, partial])

  return <section className="space-y-1 border-b px-3 py-2" aria-label="Live transcript">
    <h2 className="text-xs font-semibold">Live transcript</h2>
    {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
    <div ref={scroll} className="max-h-32 space-y-1 overflow-y-auto text-xs" tabIndex={0}
      onScroll={event => {
        const box = event.currentTarget
        follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24
      }}>
      {lines.map((line, index) => <p key={index}>{line}</p>)}
      {partial && <p className="text-muted-foreground">{partial}</p>}
      {!lines.length && !partial && <p className="text-muted-foreground">Waiting for transcript…</p>}
    </div>
  </section>
}
