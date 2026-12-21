import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, AudioLines, CheckSquare, ChevronRight, Clock, Disc3, LoaderCircle, Mic, RefreshCw, Search, Square, X } from 'lucide-react'
import type { MeetingDetail, MeetingSummary } from '../types'
import { getMeetingDetail, getMeetingTranscript, listMeetings, type MeetingTranscriptSegment } from '../lib/meetings'
import { readCache, scopedCacheKey, writeCache } from '../lib/cache'
import { MeetingLinkForm } from '../components/MeetingLinkForm'
import { postJson } from '../lib/api'
import { ModalSheet } from '../components/ModalSheet'
import { OfflineBanner } from '../components/OfflineBanner'
import { usePullToRefresh } from '../hooks/usePullToRefresh'
import {
  actionItemDetail,
  actionItemText,
  isActionItemDone,
  visibleActionItems,
} from '../lib/meetingActionItems'
import { pullProgress } from '../lib/pullToRefresh'
import { PlanLimitNotice } from '../components/PlanLimitNotice'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useMobileAuth } from '../AuthContext'
import { formatElapsed, type MeetingRecorder } from '../hooks/useMeetingRecorder'
import type { LiveTranscriptState } from '../lib/liveTranscript'

function meetingTimeLabel(meeting: MeetingSummary): string {
  if (!meeting.started_at) return 'Not started'
  const started = new Date(meeting.started_at)
  const label = started.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  if (!meeting.stopped_at) return label
  const minutes = Math.max(1, Math.round((new Date(meeting.stopped_at).getTime() - started.getTime()) / 60_000))
  return `${label} · ${minutes} min`
}

function statusLabel(meeting: MeetingSummary): { text: string; tone: 'live' | 'working' | 'ready' } {
  if (meeting.status === 'recording' || meeting.status === 'active') return { text: 'Recording', tone: 'live' }
  const processing = [meeting.transcript_status, meeting.summary_status, meeting.recommendations_status]
    .some((status) => status === 'pending' || status === 'processing')
  if (processing) return { text: 'Generating notes…', tone: 'working' }
  return { text: 'Notes ready', tone: 'ready' }
}

function MeetingDetailSheet({ meetingId, onClose }: { meetingId: string; onClose: () => void }) {
  const [detail, setDetail] = useState<MeetingDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [stopping, setStopping] = useState(false)

  useEffect(() => {
    let active = true
    getMeetingDetail(meetingId)
      .then((next) => { if (active) setDetail(next) })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : 'Unable to load this meeting.') })
    return () => { active = false }
  }, [meetingId])

  return (
    <ModalSheet onClose={onClose}>
        <div className="section-heading">
          <div><p className="eyebrow">MEETING</p><h2>{detail?.title ?? 'Meeting notes'}</h2></div>
          <button className="icon-button" aria-label="Close" onClick={onClose}><X /></button>
        </div>
        {error ? <div className="notice error">{error}</div> : null}
        {!detail && !error ? <div className="empty-state"><LoaderCircle className="spin" /><p>Opening meeting notes…</p></div> : null}
        {detail ? (
          <div className="detail-stack">
            <p><Clock size={16} /> {meetingTimeLabel(detail)}</p>
            {detail.status === 'recording' && detail.metadata?.external_provider === 'meetily' &&
              <button className="button secondary" disabled={stopping} onClick={async () => {
                setStopping(true)
                try {
                  await postJson(`/api/meetings/${meetingId}/stop`, { finalize: true })
                  setDetail(await getMeetingDetail(meetingId))
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : 'Could not stop the meeting bot.')
                } finally { setStopping(false) }
              }}>Stop meeting bot</button>}
            {detail.summary_markdown
              ? <p className="event-notes">{detail.summary_markdown}</p>
              : <div className="notice">{statusLabel(detail).tone === 'working'
                ? 'ScholarCal is still transcribing and summarizing this meeting. Check back shortly.'
                : 'No summary was generated for this meeting.'}</div>}
            {/* Gated on what will render, not on how many rows came back —
                the two disagreeing is what left a heading over nothing. */}
            {visibleActionItems(detail.action_items).length > 0 ? (
              <div>
                <h3 className="meeting-subheading"><CheckSquare size={15} /> Action items</h3>
                <ul className="meeting-action-list">
                  {visibleActionItems(detail.action_items).map((item, index) => {
                    const detailLine = actionItemDetail(item)
                    return (
                      <li key={item.id ?? index} className={isActionItemDone(item) ? 'done' : undefined}>
                        <span>{actionItemText(item)}</span>
                        {detailLine ? <small>{detailLine}</small> : null}
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
    </ModalSheet>
  )
}

/**
 * What the recorder is hearing, while it is still hearing it.
 *
 * Recording gave no feedback at all until the summary landed minutes later, so
 * there was no way to tell a working microphone from a dead one. The server has
 * always served these segments; nothing on mobile ever asked for them.
 */
function LiveRecordingPanel({ meetingId, elapsed, live }: { meetingId: string; elapsed: number; live: LiveTranscriptState | null }) {
  const [segments, setSegments] = useState<MeetingTranscriptSegment[]>([])
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    // Only ask for what arrived since the last poll; re-downloading the whole
    // transcript every few seconds made egress grow quadratically with length.
    let lastIndex: number | undefined
    const poll = () => {
      if (document.hidden) return
      getMeetingTranscript(meetingId, lastIndex)
        .then((next) => {
          if (!active || next.length === 0) return
          lastIndex = next[next.length - 1].segment_index
          setSegments((prev) => (lastIndex === undefined || prev.length === 0 ? next : [...prev, ...next]))
        })
        // Segments arrive a minute at a time; a missed poll is not an error
        // worth showing over a recording in progress.
        .catch(() => {})
    }
    poll()
    const timer = window.setInterval(poll, 5_000)
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') poll()
    }
    document.addEventListener('visibilitychange', refreshWhenVisible)

    let removeNativeListener: (() => Promise<void>) | null = null
    void import('@capacitor/app').then(async ({ App }) => {
      const listener = await App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) poll()
      })
      if (!active) void listener.remove()
      else removeNativeListener = () => listener.remove()
    }).catch(() => undefined)

    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      void removeNativeListener?.()
    }
  }, [meetingId])

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: 'smooth' })
  }, [segments.length])

  return (
    <section className="live-recording" aria-live="polite">
      <header>
        <span className="live-dot" aria-hidden="true" />
        <strong>Recording</strong>
        <span className="live-elapsed">{formatElapsed(elapsed)}</span>
      </header>
      <div className="live-transcript" ref={bodyRef}>
        {/* The uploaded segments are authoritative, so they win wherever they
            exist. The streaming text fills the minute before the first one
            lands, and is dropped as soon as it does — showing both would say
            the same words twice. */}
        {segments.length > 0
          ? segments.map((segment) => (
            <p key={segment.segment_index}>
              {segment.speaker_label ? <strong>{segment.speaker_label}: </strong> : null}
              {segment.text}
            </p>
          ))
          : live && (live.committed.length > 0 || live.partial)
            ? <>
                {live.committed.map((phrase, index) => <p key={index}>{phrase}</p>)}
                {live.partial ? <p className="live-partial">{live.partial}</p> : null}
              </>
            : <p className="muted">Listening… the transcript appears here as it is captured.</p>}
      </div>
    </section>
  )
}

/**
 * One row of the list. There is deliberately no select/delete mode: the API has
 * no endpoint that deletes a meeting (GET /api/meetings/[meetingId] only), so
 * a delete control here could only ever fail. See apiRouteContract.test.ts.
 */
function MeetingCard({ meeting, onOpen }: {
  meeting: MeetingSummary
  onOpen: () => void
}) {
  const status = statusLabel(meeting)
  return (
    <button
      type="button"
      className="meeting-card"
      onClick={onOpen}
    >
      <span className="meeting-card-icon"><AudioLines /></span>
      <span className="meeting-card-main">
        <strong>{meeting.title}</strong>
        <small>{meetingTimeLabel(meeting)}</small>
        <span className={`meeting-status ${status.tone}`}>{status.text}</span>
      </span>
      <ChevronRight />
    </button>
  )
}

export function MeetingsScreen({ recorder, onOpenSubscriptions, recordRequest }: { recorder: MeetingRecorder; onOpenSubscriptions: () => void; recordRequest?: object }) {
  const online = useOnlineStatus()
  const { user } = useMobileAuth()
  const cacheKey = scopedCacheKey(user?.id ?? 'anonymous', 'meetings')
  const cached = readCache<MeetingSummary[]>(cacheKey)
  const [meetings, setMeetings] = useState<MeetingSummary[]>(cached?.data ?? [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  // IOS-010: the Control Center "Record" control and the "Record a meeting"
  // shortcut land here. They only ask; recording starts when the person taps
  // Start recording below, which is the same consent as the Record button.
  const [recordPrompt, setRecordPrompt] = useState(false)
  useEffect(() => { if (recordRequest) setRecordPrompt(true) }, [recordRequest])

  const load = useCallback(async () => {
    if (!navigator.onLine) return
    setLoading(true); setError(null)
    try {
      const next = await listMeetings()
      setMeetings(next)
      writeCache(cacheKey, next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load meetings.')
    } finally { setLoading(false) }
  }, [cacheKey])

  useEffect(() => { void load() }, [load, online])

  const pull = usePullToRefresh(load)

  const filtered = meetings.filter((meeting) => meeting.title.toLowerCase().includes(query.trim().toLowerCase()))

  return (
    <div className="screen-content" {...pull.handlers}>
      <div className="pull-indicator" style={{ height: pull.distance }} aria-hidden={pull.distance === 0}>
        {pull.refreshing
          ? <LoaderCircle className="spin" />
          : <ArrowDown style={{ opacity: pullProgress(pull.distance) }} />}
      </div>
      {!online ? <OfflineBanner savedAt={cached?.savedAt} /> : null}
      <header className="screen-header">
        <p className="eyebrow">MEETINGS</p>
        <div className="screen-header-actions">
          <button
            type="button"
            className={`meeting-record-pill ${recorder.session ? 'recording' : ''}`}
            // Stop must stay reachable offline: losing signal mid-lecture used
            // to grey out the only control that ends the recording.
            disabled={(!online && !recorder.session) || !recorder.supported || recorder.busy}
            onClick={() => void recorder.toggle()}
            aria-label={recorder.session ? 'Stop meeting recording' : 'Record a meeting'}
          >
            {recorder.busy ? <LoaderCircle className="spin" /> : recorder.session ? <Square /> : <Disc3 />}
            <span>{recorder.session ? formatElapsed(recorder.elapsed) : 'Record'}</span>
          </button>
          <button className="icon-button" disabled={loading || !online} onClick={() => void load()} aria-label="Refresh meetings"><RefreshCw className={loading ? 'spin' : ''} /></button>
        </div>
      </header>
      {user && <MeetingLinkForm key={user.id} userId={user.id} online={online}
        onRefresh={load} onOpen={setOpenId} onViewPlans={onOpenSubscriptions} />}
      {recordPrompt && !recorder.session ? (
        <div className="notice record-consent" role="dialog" aria-label="Start recording">
          <p><strong>Start recording this meeting?</strong> Let everyone know they are being recorded.</p>
          <div className="invitation-actions">
            <button type="button" className="button primary" disabled={!online || !recorder.supported || recorder.busy}
              onClick={() => { setRecordPrompt(false); void recorder.toggle() }}><Mic size={17} /> Start recording</button>
            <button type="button" onClick={() => setRecordPrompt(false)}>Not now</button>
          </div>
        </div>
      ) : null}
      {meetings.length > 0 ? (
        <div className="note-search">
          <Search />
          <input aria-label="Search meetings" value={query} placeholder="Search meetings" onChange={(event) => setQuery(event.target.value)} />
          {query ? <button type="button" className="note-search-clear" aria-label="Clear search" onClick={() => setQuery('')}><X size={11} /></button> : null}
        </div>
      ) : null}
      {error || recorder.error ? <div className="notice error">{error ?? recorder.error}</div> : null}
      {/* Spending the weekly recording allowance used to be silent: the hook
          set usageLimit and no screen read it, so Record simply did nothing. */}
      {recorder.usageLimit ? <PlanLimitNotice limit={recorder.usageLimit} onDismiss={recorder.dismissUsageLimit} onViewPlans={onOpenSubscriptions} /> : null}
      {recorder.finishFailed && recorder.session ? (
        <div className="notice error">
          The recording stopped but its upload did not finish. Tap Record again to retry, or
          {' '}<button type="button" className="link-button" onClick={recorder.discard}>discard it</button>.
        </div>
      ) : null}
      {recorder.session && recorder.interrupted ? (
        <div className="notice error" role="status">
          iPhone paused the microphone while ScholarCal was in the background. Keep ScholarCal open to record; it resumes automatically when you return.
        </div>
      ) : recorder.session && recorder.hadInterruption && !recorder.finishFailed ? (
        <div className="notice" role="status">
          Recording resumed. Anything said while ScholarCal was in the background is not in the transcript.
        </div>
      ) : null}
      {recorder.session ? <LiveRecordingPanel meetingId={recorder.session.meetingId} elapsed={recorder.elapsed} live={recorder.live} /> : null}
      {meetings.length === 0 && !loading ? (
        <div className="empty-state">
          <AudioLines />
          <h3>No meetings yet</h3>
          <p>Record here and ScholarCal will turn the audio into a transcript, summary, and action items.</p>
          <button className="button primary" disabled={!online || !recorder.supported || recorder.busy} onClick={() => void recorder.toggle()}><Mic size={17} /> Record a meeting</button>
        </div>
      ) : null}
      {meetings.length > 0 && filtered.length === 0 ? <p className="empty-hint">No matching meetings.</p> : null}
      <div className="meeting-list">
        {filtered.map((meeting) => (
          <MeetingCard
            key={meeting.id}
            meeting={meeting}
            onOpen={() => setOpenId(meeting.id)}
          />
        ))}
      </div>
      {openId ? <MeetingDetailSheet meetingId={openId} onClose={() => setOpenId(null)} /> : null}
    </div>
  )
}
