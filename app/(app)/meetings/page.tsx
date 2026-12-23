'use client'

// PROTECTED SURFACE — read before changing.
// Invariant: session status shown here must come from persisted session
// state, not optimistic client state — an in-progress capture must always
// terminate in a visible completed/failed outcome.
// This page is a VIEW onto a capture, never its owner. The recorder lives in
// src/components/meetings/RecordingProvider.tsx, mounted by the app shell, so
// that leaving this route cannot end a recording. Do not reintroduce recorder
// state, media refs, or an unmount cleanup that stops or cancels a session
// here — that is precisely the bug MTG-009 exists to prevent.
// Governing requirement(s): MTG-001, MTG-002, MTG-009 (docs/spec/meeting-capture-bots.md)
// Regression tests: lib/meetings/recordingSession.test.ts, lib/meetings/*.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.

import { CreditHint } from '@/components/credits/Credits'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MeetingOrganizationControls, useTaggableOrganizations } from '@/components/meetings/MeetingOrganizationControls'
import Link from 'next/link'
import { Mic, NotebookPen, Square, Pause, Play, Youtube } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { ToastAction } from '@/components/ui/toast'
import { followUpBodyFor } from '@/lib/meetings/followUpEmail'
import { MeetingsView, type MeetingViewData } from '@/components/meetings/MeetingsView'
import { buildMeetingsQuery, shouldShowMoreMeetings } from '@/components/meetings/meetingPagination'
import { LiveTranscriptPanel } from '@/components/meetings/LiveTranscriptPanel'
import { ScheduleMeetingPortal } from '@/components/meetings/ScheduleMeetingPortal'
import { BookingLinkManager } from '@/components/booking/BookingLinkManager'
import { createClient as createBrowserSupabaseClient } from '@/lib/supabase/client'
import { useRecording } from '@/components/meetings/RecordingProvider'
import { describeMicrophone } from '@/lib/meetings/microphoneSelection'
import { isVideoSummariesEnabled } from '@/lib/videos/featureFlags'
import { detectYouTubeLink, summarizeButtonLabel } from '@/lib/videos/youtubeLink'
import { resolveVideoSummariesEnabled, YOUTUBE_SUMMARY_PLAN_LABEL, youTubeSummaryAccess } from '@/lib/videos/youtubeAccess'
import { PLAYLIST_MAX_ITEMS, useYouTubeSummaryJob } from '@/components/videos/useYouTubeSummaryJob'
import { YouTubeJobProgress } from '@/components/videos/YouTubeJobProgress'

type MeetingListItem = {
  id: string
  title: string
  status: string
  started_at: string
  /** ORG-008: organization tag (files the meeting; shares nothing). */
  organization_id?: string | null
}

type MeetingDetailResponse = {
  data?: {
    id: string
    title: string
    status: string
    started_at: string
    metadata?: MeetingViewData['metadata']
    summary_markdown?: string | null
    note_id?: string | null
    recommendations?: Array<{ id: number; text: string; item_type: string }>
    action_items?: Array<{ id: string; task: string; status?: string }>
    lecture_notes?: MeetingViewData['lecture_notes']
  }
}

type MeetingTranscriptSegment = {
  segment_index: number
  text: string
}

type MeetingTranscriptResponse = {
  success?: boolean
  data?: MeetingTranscriptSegment[]
}

const meetingsEnabled = ['1', 'true', 'yes', 'on'].includes(String(process.env.NEXT_PUBLIC_FEATURE_MEETINGS_V1 ?? process.env.FEATURE_MEETINGS_V1 ?? 'false').toLowerCase())
// MTG-020: with video summaries on, a YouTube link pasted into the link field
// summarizes the video or playlist instead of recording. Off, the field is the
// plain recorder/meeting-bot link it always was. The build-time flag is only
// the initial guess; the server's runtime flag replaces it once loaded.
const buildVideoSummariesEnabled = isVideoSummariesEnabled()

export default function MeetingsPage() {
  const [meetingId, setMeetingId] = useState<string | null>(null)
  const [meetingUrl, setMeetingUrl] = useState('')
  const [sessions, setSessions] = useState<MeetingListItem[]>([])
  const [meetingsTotalCount, setMeetingsTotalCount] = useState<number | null>(null)
  const [meetingsPage, setMeetingsPage] = useState(1)
  const [meetingsLoadingMore, setMeetingsLoadingMore] = useState(false)
  const [hideFailedMeetings, setHideFailedMeetings] = useState(false)
  // ORG-008: list only meetings tagged with one organization.
  const [organizationFilter, setOrganizationFilter] = useState<string | null>(null)
  const taggableOrganizations = useTaggableOrganizations()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [details, setDetails] = useState<Record<string, MeetingViewData>>({})
  const detailsRef = useRef(details)
  detailsRef.current = details
  const [followUpRecipients, setFollowUpRecipients] = useState('')
  const refreshTimerRef = useRef<number | null>(null)

  // Capture lives in the app shell, not here. This page is one view onto it —
  // which is the point: leaving the page no longer ends the recording.
  const {
    snapshot,
    isRecording,
    working: recordingWorking,
    elapsedDisplay,
    selectableMicrophones,
    microphoneAvailability,
    requestMicrophoneAccess,
    selectedMicId,
    selectMicrophone,
    microphoneRisk,
    captureSystemAudio,
    setCaptureSystemAudio,
    startRecording: beginRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    settledNonce,
    activeNoteId,
  } = useRecording()

  const activeMeetingId = snapshot.meetingId
  const isPaused = snapshot.phase === 'paused'
  const uploadRetryPending = snapshot.phase === 'needs_retry'

  const startRecording = useCallback(async () => {
    if (!meetingsEnabled) {
      toast({ title: 'Meetings disabled', description: 'Enable NEXT_PUBLIC_FEATURE_MEETINGS_V1 to record meetings.' })
      return
    }
    const meetingId = await beginRecording({ meetingUrl })
    if (meetingId) setSelectedId(meetingId)
  }, [beginRecording, meetingUrl])

  const displayedMeetings = useMemo(
    () => sessions.map((session) => {
      const detail = details[session.id]
      if (!detail) return session

      return {
        ...detail,
        ...session,
        summary: detail.summary,
        recommendations: detail.recommendations,
        action_items: detail.action_items,
      }
    }),
    [sessions, details],
  )

  const loadMeetings = useCallback(async (page = 1) => {
    if (!meetingsEnabled) return
    const res = await fetch(`/api/meetings?${buildMeetingsQuery({ limit: 20, page, hideFailed: hideFailedMeetings, organizationId: organizationFilter })}`, { credentials: 'include' })
    if (!res.ok) throw new Error('Could not load meetings')
    const body = await res.json() as { data?: MeetingListItem[]; count?: number | null }
    const rows = body.data ?? []
    setSessions((prev) => {
      if (page === 1) return rows
      const seen = new Set(prev.map((session) => session.id))
      return [...prev, ...rows.filter((session) => !seen.has(session.id))]
    })
    setMeetingsTotalCount(typeof body.count === 'number' ? body.count : null)
    setMeetingsPage(page)
    if (page === 1 && rows[0]?.id) setSelectedId((current) => current ?? rows[0].id)
  }, [hideFailedMeetings, organizationFilter])

  // A pasted YouTube link turns the primary button into Summarize (MTG-020).
  const [billingTier, setBillingTier] = useState<string | null>(null)
  const [serverVideoSummaries, setServerVideoSummaries] = useState<boolean | null>(null)
  const videoSummariesEnabled = resolveVideoSummariesEnabled(serverVideoSummaries, buildVideoSummariesEnabled)
  const youtubeLink = useMemo(
    () => (videoSummariesEnabled ? detectYouTubeLink(meetingUrl) : null),
    [meetingUrl, videoSummariesEnabled],
  )
  useEffect(() => {
    let cancelled = false
    void fetch('/api/billing/entitlements', { credentials: 'include' })
      .then(async (res) => (res.ok ? (await res.json()) as { tier?: string; features?: { videoSummaries?: boolean } } : null))
      .then((body) => {
        if (cancelled || !body) return
        if (typeof body.tier === 'string') setBillingTier(body.tier)
        if (typeof body.features?.videoSummaries === 'boolean') setServerVideoSummaries(body.features.videoSummaries)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  const youtubeAccess = youTubeSummaryAccess(billingTier)
  const youtube = useYouTubeSummaryJob({
    // Each summarized video lands as a meeting session; refresh the list, and
    // open it when it was the one video just summarized (not mid-playlist).
    onMeetingReady: (id, source) => {
      if (source === 'direct') setSelectedId(id)
      void loadMeetings().catch(() => {})
    },
  })

  const summarizeLink = useCallback(async () => {
    if (!youtubeLink || youtubeAccess === 'upgrade') return
    const accepted = youtubeLink.kind === 'playlist'
      ? await youtube.summarizePlaylist(youtubeLink.url)
      : await youtube.summarizeVideo(youtubeLink.url)
    if (accepted) setMeetingUrl('')
  }, [youtubeLink, youtubeAccess, youtube])

  const loadMoreMeetings = useCallback(async () => {
    setMeetingsLoadingMore(true)
    try {
      await loadMeetings(meetingsPage + 1)
    } finally {
      setMeetingsLoadingMore(false)
    }
  }, [loadMeetings, meetingsPage])

  // reuseTranscript: summary/recommendation/action-item changes never alter the
  // transcript, so re-downloading it on each realtime event was pure egress.
  const loadDetail = useCallback(async (id: string, options: { reuseTranscript?: boolean } = {}) => {
    if (!meetingsEnabled) return

    const reuse = options.reuseTranscript ? detailsRef.current[id] : undefined
    const keepTranscript = Boolean(reuse)

    const [detailRes, transcriptRes] = await Promise.all([
      fetch(`/api/meetings/${id}`, { credentials: 'include' }),
      keepTranscript ? Promise.resolve(null) : fetch(`/api/meetings/${id}/transcript`, { credentials: 'include' }),
    ])

    if (!detailRes.ok) throw new Error('Could not load meeting details')

    const body = await detailRes.json() as MeetingDetailResponse
    const payload = body.data
    if (!payload?.id) return

    let transcriptText: string | null = keepTranscript ? (reuse?.transcript_text ?? null) : null
    let transcriptSegments = keepTranscript ? (reuse?.transcript_segments ?? 0) : 0
    if (transcriptRes?.ok) {
      const transcriptBody = await transcriptRes.json() as MeetingTranscriptResponse
      const segments = Array.isArray(transcriptBody.data) ? transcriptBody.data : []
      transcriptSegments = segments.length
      transcriptText = segments.map((segment) => segment.text).filter(Boolean).join('\n') || null
    }

    setDetails((prev) => ({
      ...prev,
      [id]: {
        id: payload.id,
        title: payload.title,
        status: payload.status,
        started_at: payload.started_at,
        metadata: payload.metadata,
        summary: { summary_markdown: payload.summary_markdown ?? null },
        note_id: payload.note_id ?? null,
        transcript_text: transcriptText,
        transcript_segments: transcriptSegments,
        recommendations: payload.recommendations ?? [],
        action_items: payload.action_items ?? [],
        lecture_notes: payload.lecture_notes ?? null,
      },
    }))
  }, [])

  useEffect(() => {
    void loadMeetings().catch(() => {
      toast({ title: 'Meetings unavailable', description: 'Could not load recent meetings.', variant: 'destructive' })
    })
  }, [loadMeetings])

  // A capture can now be started or stopped from anywhere in the app, so this
  // list refreshes when the shell says a session settled — not when a button on
  // this page was pressed.
  useEffect(() => {
    if (settledNonce === 0) return
    void loadMeetings().catch(() => {})
  }, [settledNonce, loadMeetings])

  useEffect(() => {
    if (!selectedId) return
    if (details[selectedId]) return
    void loadDetail(selectedId).catch(() => {
      toast({ title: 'Meeting details unavailable', description: 'Could not load meeting detail panel.', variant: 'destructive' })
    })
  }, [selectedId, details, loadDetail])

  useEffect(() => {
    if (!meetingsEnabled) return

    const supabase = createBrowserSupabaseClient()
    let disposed = false
    let channel: ReturnType<typeof supabase.channel> | null = null

    // Stays true only while every debounced event allows reusing the transcript.
    let pendingReuseTranscript = true
    const queueRefresh = (changedMeetingId?: string, reuseTranscript = false) => {
      pendingReuseTranscript = pendingReuseTranscript && reuseTranscript
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current)
      }

      refreshTimerRef.current = window.setTimeout(() => {
        void loadMeetings().catch(() => {})
        const targetMeetingId = changedMeetingId || selectedId
        if (targetMeetingId) {
          void loadDetail(targetMeetingId, { reuseTranscript: pendingReuseTranscript }).catch(() => {})
        }
        pendingReuseTranscript = true
      }, 250)
    }

    void supabase.auth.getUser().then(({ data: { user } }) => {
      if (disposed || !user) return

      channel = supabase
        .channel(`meetings:${user.id}:${selectedId ?? 'all'}`)
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'meeting_sessions',
          filter: `user_id=eq.${user.id}`,
        }, (payload) => {
          const changedMeetingId = String((payload.new as { id?: string } | null)?.id ?? (payload.old as { id?: string } | null)?.id ?? '')
          queueRefresh(changedMeetingId || undefined)
        })
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'meeting_summaries',
          filter: `user_id=eq.${user.id}`,
        }, (payload) => {
          const changedMeetingId = String((payload.new as { meeting_id?: string } | null)?.meeting_id ?? (payload.old as { meeting_id?: string } | null)?.meeting_id ?? '')
          queueRefresh(changedMeetingId || undefined, true)
        })
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'meeting_recommendations',
          filter: `user_id=eq.${user.id}`,
        }, (payload) => {
          const changedMeetingId = String((payload.new as { meeting_id?: string } | null)?.meeting_id ?? (payload.old as { meeting_id?: string } | null)?.meeting_id ?? '')
          queueRefresh(changedMeetingId || undefined, true)
        })
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'meeting_action_items',
          filter: `user_id=eq.${user.id}`,
        }, (payload) => {
          const changedMeetingId = String((payload.new as { meeting_id?: string } | null)?.meeting_id ?? (payload.old as { meeting_id?: string } | null)?.meeting_id ?? '')
          queueRefresh(changedMeetingId || undefined, true)
        })
        .subscribe()
    })

    return () => {
      disposed = true
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current)
        refreshTimerRef.current = null
      }
      if (channel) {
        void supabase.removeChannel(channel)
      }
    }
  }, [loadDetail, loadMeetings, selectedId])

  // Follow-up errors that need a Google permission carry a reconnectUrl; offer
  // it as a button instead of a dead-end error toast.
  const followUpError = (payload: { error?: string; reconnectUrl?: string }, fallback: string) => {
    const error = new Error(payload.error ?? fallback) as Error & { reconnectUrl?: string }
    if (payload.reconnectUrl) error.reconnectUrl = payload.reconnectUrl
    return error
  }

  const showFollowUpError = (title: string, error: unknown) => {
    const reconnectUrl = (error as { reconnectUrl?: string } | null)?.reconnectUrl
    toast({
      title,
      description: error instanceof Error ? error.message : 'Unknown error',
      variant: 'destructive',
      action: reconnectUrl ? (
        <ToastAction altText="Grant Gmail access" onClick={() => { window.location.href = reconnectUrl }}>
          Grant access
        </ToastAction>
      ) : undefined,
    })
  }

  // The follow-up sends the meeting summary to the recipients entered in the
  // field; there is no separate composed email.
  const draftFollowUp = async (id: string) => {
    const body = followUpBodyFor(details[id])
    if (!body) throw new Error('Generate a meeting summary before drafting a follow-up.')

    const res = await fetch(`/api/meetings/${id}/follow-up`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'draft', body }),
    })
    const payload = await res.json().catch(() => ({})) as { error?: string; reconnectUrl?: string }
    if (!res.ok) throw followUpError(payload, 'Could not draft follow-up')
    toast({ title: 'Draft saved', description: 'Follow-up draft saved from meeting context.' })
  }

  const sendFollowUp = async (id: string, recipients: string[]) => {
    const detail = details[id]
    const body = followUpBodyFor(detail)
    if (!body) throw new Error('Generate a meeting summary before sending a follow-up.')
    if (recipients.length === 0) throw new Error('Please enter at least one recipient email.')

    const res = await fetch(`/api/meetings/${id}/follow-up`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        action: 'send',
        confirm_send: true,
        to: recipients,
        subject: `Follow-up: ${detail?.title ?? 'Meeting'}`,
        body,
      }),
    })
    const payload = await res.json().catch(() => ({})) as { error?: string; reconnectUrl?: string }
    if (!res.ok) throw followUpError(payload, 'Could not send follow-up')
    toast({ title: 'Follow-up sent', description: 'Your Gmail follow-up has been sent.' })
  }

  return (
    <div className="h-full p-4 md:p-6 space-y-4">
      <ScheduleMeetingPortal />
      <BookingLinkManager />
      <Card data-tour="meetings-record">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mic className="h-5 w-5" />
            Meetings
          </CardTitle>
          <CardDescription>
            Record meetings, transcribe conversations, and generate AI notes/action items.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isRecording ? (
            <div className="flex items-center justify-between rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-4">
              <div className="flex items-center gap-3">
                <span className="relative flex h-3 w-3">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-red-800 dark:text-red-200">
                      {uploadRetryPending ? 'Recording save needs retry' : isPaused ? 'Recording paused' : 'Recording in progress'}
                    </p>
                    {!isPaused && !uploadRetryPending && (
                      <div className="flex items-end gap-0.5 h-4">
                        {[0.3, 0.6, 1, 0.7, 0.4].map((scale, i) => (
                          <div
                            key={i}
                            className="w-1 rounded-full transition-all duration-100"
                            style={{
                              height: `${Math.max(4, (snapshot.micLevel * scale * 16) / 100)}px`,
                              backgroundColor: snapshot.micLevel > 10 ? '#22c55e' : '#d1d5db',
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-red-600 dark:text-red-400">
                    {elapsedDisplay} elapsed {activeMeetingId && `· Session ${activeMeetingId.slice(0, 8)}…`}
                  </p>
                  {/* A recording that captures nothing used to look identical to
                      one that is working, right up until it settled as failed. */}
                  {snapshot.captureWarning && (
                    <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400" role="status">
                      {snapshot.captureWarning}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {/* The note exists from the moment recording starts, so it can
                    be typed and drawn in during the meeting rather than only
                    after the summary lands. */}
                {activeNoteId && (
                  <Button asChild type="button" size="sm" variant="outline">
                    <Link href={`/notes?id=${activeNoteId}`}>
                      <NotebookPen className="h-4 w-4 mr-1.5" />
                      Take notes
                    </Link>
                  </Button>
                )}
                {!uploadRetryPending && (
                  isPaused ? (
                    <Button type="button" size="sm" variant="outline" onClick={resumeRecording} disabled={recordingWorking}>
                      <Play className="h-4 w-4 mr-1.5" />
                      Resume
                    </Button>
                  ) : (
                    <Button type="button" size="sm" variant="outline" onClick={pauseRecording} disabled={recordingWorking}>
                      <Pause className="h-4 w-4 mr-1.5" />
                      Pause
                    </Button>
                  )
                )}
                <Button type="button" size="sm" variant="destructive" onClick={() => void stopRecording()} disabled={recordingWorking}>
                  <Square className="h-4 w-4 mr-1.5" />
                  {recordingWorking ? (uploadRetryPending ? 'Retrying…' : 'Stopping…') : uploadRetryPending ? 'Retry save' : 'Stop'}
                </Button>
              </div>
            </div>
          ) : null}

          {/* Setup sits in one row rather than a stack. Everything above the
              meeting list is scrolled past on every visit, and the point of this
              page is the meetings. */}
          {!isRecording && (
            <div className="space-y-3">
              <div className="grid gap-4 md:grid-cols-2">
                {/* Which microphone records. There was no picker at all, and
                    getUserMedia carried no deviceId, so Chrome used whichever
                    device it had remembered for this origin rather than the
                    system default. */}
                <div className="space-y-1">
                  <label htmlFor="meeting-mic" className="text-xs font-medium text-muted-foreground">
                    Microphone
                  </label>
                  {/* An empty picker is usually permission, not absent
                      hardware: browsers withhold device identity until access is
                      granted, and permission is per-origin. */}
                  {microphoneAvailability === 'permission_required' ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => void requestMicrophoneAccess()}>
                        <Mic className="h-4 w-4 mr-1.5" />
                        Allow microphone access
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        to choose which microphone records
                      </span>
                    </div>
                  ) : (
                    <select
                      id="meeting-mic"
                      className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                      value={selectedMicId ?? ''}
                      onChange={(event) => selectMicrophone(event.target.value || null)}
                      disabled={microphoneAvailability === 'none'}
                    >
                      {microphoneAvailability === 'none' && <option value="">No microphone detected</option>}
                      {selectableMicrophones.map((device, index) => (
                        <option key={device.deviceId} value={device.deviceId}>
                          {describeMicrophone(device, index)}
                        </option>
                      ))}
                    </select>
                  )}
                  {microphoneRisk && <p className="text-xs text-amber-700 dark:text-amber-400">{microphoneRisk}</p>}
                  {snapshot.micNotice && <p className="text-xs text-amber-700 dark:text-amber-400">{snapshot.micNotice}</p>}
                  {microphoneAvailability === 'none' && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      Connect an audio input device to record.
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground" htmlFor="meetingUrl">
                    {videoSummariesEnabled ? 'Meeting or YouTube link' : 'External meeting link'} <span className="font-normal">(optional)</span>
                  </label>
                  <Input
                    id="meetingUrl"
                    name="meetingUrl"
                    className="h-9"
                    placeholder={videoSummariesEnabled
                      ? 'Zoom/Meet link, or a YouTube video or playlist'
                      : 'https://meet.google.com/... or https://zoom.us/j/...'}
                    value={meetingUrl}
                    onChange={(event) => {
                      setMeetingUrl(event.target.value)
                      if (youtube.error) youtube.clearError()
                    }}
                  />
                  <p className="text-xs text-muted-foreground">
                    {youtubeLink
                      ? youtubeLink.kind === 'playlist'
                        ? `Summarizes up to ${PLAYLIST_MAX_ITEMS} videos from this playlist in the background; each lands in your meetings.`
                        : 'Summarizes this video; the transcript and summary land in your meetings.'
                      : videoSummariesEnabled
                        ? 'Send the meeting bot to join a live call, or paste a YouTube link to summarize it.'
                        : 'Send the meeting bot to join a live call and stream its transcript back.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                {youtubeLink ? (
                  <div className="text-xs" role={youtube.error ? 'alert' : undefined}>
                    {youtubeAccess === 'upgrade' ? (
                      <span className="text-muted-foreground">
                        YouTube summaries are part of {YOUTUBE_SUMMARY_PLAN_LABEL}.{' '}
                        <Link href="/pricing" className="text-primary underline">See plans</Link>
                      </span>
                    ) : youtube.error ? (
                      <span className="text-destructive">{youtube.error.message}</span>
                    ) : null}
                  </div>
                ) : (
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={captureSystemAudio}
                    onChange={(event) => setCaptureSystemAudio(event.target.checked)}
                  />
                  <span>
                    Also capture audio playing on this computer
                    <span className="block text-muted-foreground">
                      For online meetings. Turn this off to record an in-person lecture from the
                      microphone alone and skip the screen-share prompt.
                    </span>
                  </span>
                </label>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  {youtubeLink ? <CreditHint kind="youtube_summary" /> : <CreditHint kind="meeting_transcription" />}
                  {youtubeLink ? (
                    <Button
                      type="button"
                      onClick={() => void summarizeLink()}
                      disabled={youtube.working !== null || youtubeAccess === 'upgrade'}
                    >
                      <Youtube className="h-4 w-4 mr-1.5" />
                      {youtube.working ? 'Summarizing…' : summarizeButtonLabel(youtubeLink)}
                    </Button>
                  ) : (
                    <Button type="button" onClick={() => void startRecording()} disabled={recordingWorking}>
                      <Mic className="h-4 w-4 mr-1.5" />
                      {recordingWorking ? 'Starting…' : 'Start recording'}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* A queued video or playlist: per-video progress until it settles (MTG-019). */}
          {youtube.job && (
            <YouTubeJobProgress job={youtube.job} jobItems={youtube.jobItems} running={youtube.jobRunning} />
          )}

          {isRecording && activeMeetingId && (
            <LiveTranscriptPanel key={activeMeetingId} meetingId={activeMeetingId} isRecording={isRecording} />
          )}

          <MeetingOrganizationControls
            organizations={taggableOrganizations}
            filter={organizationFilter}
            onFilterChange={(next) => {
              setOrganizationFilter(next)
              setSelectedId(null)
              setDetails({})
              setMeetingsPage(1)
            }}
            meetingId={selectedId}
            meetingOrganizationId={sessions.find((session) => session.id === selectedId)?.organization_id ?? null}
            onTagged={(id, organizationId) => setSessions((current) => current.map((session) => session.id === id ? { ...session, organization_id: organizationId } : session))}
          />

          <MeetingsView
            meetings={displayedMeetings}
            selectedMeetingId={selectedId}
            onSelectMeeting={setSelectedId}
            meetingsEnabled={meetingsEnabled}
            canShowMore={shouldShowMoreMeetings(sessions.length, meetingsTotalCount)}
            onShowMore={() => void loadMoreMeetings().catch(() => {
              toast({ title: 'Meetings unavailable', description: 'Could not load more meetings.', variant: 'destructive' })
            })}
            loadingMore={meetingsLoadingMore}
            hideFailed={hideFailedMeetings}
            onHideFailedChange={(next) => {
              setHideFailedMeetings(next)
              setSelectedId(null)
              setDetails({})
              setMeetingsPage(1)
            }}
            onDraftFollowUp={(id) => void draftFollowUp(id).catch((error) => showFollowUpError('Could not draft follow-up', error))}
            followUpRecipients={followUpRecipients}
            onFollowUpRecipientsChange={setFollowUpRecipients}
            onSendFollowUp={(id, recipients) => void sendFollowUp(id, recipients).catch((error) => showFollowUpError('Could not send follow-up', error))}
          />
        </CardContent>
      </Card>
    </div>
  )
}
