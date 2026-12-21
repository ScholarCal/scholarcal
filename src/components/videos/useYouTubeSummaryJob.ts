'use client'

/**
 * The YouTube summary flow shared by the Meetings start area (MTG-020) and the
 * standalone /videos page: POST a single video or a playlist, persist a queued
 * job's id, and poll it until it reaches a terminal state (MTG-005, MTG-019).
 * Extracted from VideoSummaryPanel unchanged in behaviour, so both surfaces run
 * the same requests and the same failure wording.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui/use-toast'
import {
  clearPersistedJobId,
  describeYouTubeFailure,
  isTerminalJobStatus,
  persistJobId,
  readPersistedJobId,
  type VideoSummaryJob,
  type VideoSummaryJobItem,
} from '@/lib/videos/summaryJob'

const POLL_INTERVAL_MS = 3000
export const PLAYLIST_MAX_ITEMS = 8

export type YouTubeSummaryKind = 'video' | 'playlist'

/** `source` is 'direct' when one video summarized inline, 'job' when a queued job item finished. */
export type MeetingReadyHandler = (meetingId: string, source: 'direct' | 'job') => void

export function useYouTubeSummaryJob({ onMeetingReady }: { onMeetingReady?: MeetingReadyHandler } = {}) {
  const [working, setWorking] = useState<YouTubeSummaryKind | null>(null)
  const [error, setError] = useState<{ kind: YouTubeSummaryKind; message: string } | null>(null)
  const [job, setJob] = useState<VideoSummaryJob | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)
  const [jobItems, setJobItems] = useState<VideoSummaryJobItem[]>([])

  // Polling must not restart when the caller passes a new callback each render.
  const onMeetingReadyRef = useRef(onMeetingReady)
  useEffect(() => { onMeetingReadyRef.current = onMeetingReady }, [onMeetingReady])
  const announced = useRef(new Set<string>())
  const announce = useCallback((meetingId: string, source: 'direct' | 'job') => {
    if (announced.current.has(meetingId)) return
    announced.current.add(meetingId)
    onMeetingReadyRef.current?.(meetingId, source)
  }, [])

  useEffect(() => {
    const resumed = readPersistedJobId()
    if (resumed) setJobId(resumed)
  }, [])

  useEffect(() => {
    if (!jobId) return
    let timer: number | null = null
    let disposed = false

    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }

    const poll = async () => {
      try {
        const response = await fetch(`/api/meetings/youtube/playlist/summary/${jobId}`, {
          credentials: 'include',
        })
        if (response.status === 404) {
          // The job is gone; keeping a stale id would poll forever.
          stop()
          clearPersistedJobId()
          if (!disposed) { setJobId(null); setJob(null); setJobItems([]) }
          return
        }
        const body = await response.json().catch(() => ({})) as {
          job?: VideoSummaryJob
          items?: VideoSummaryJobItem[]
        }
        if (!response.ok || !body.job || disposed) return

        setJob({ ...body.job, id: jobId })
        setJobItems(body.items ?? [])

        for (const item of body.items ?? []) {
          if (item.status === 'completed' && item.meeting_id) announce(item.meeting_id, 'job')
        }

        if (isTerminalJobStatus(body.job.status)) {
          stop()
          clearPersistedJobId()
          toast(
            body.job.failed_items > 0 && body.job.succeeded_items === 0
              ? {
                title: 'Video summaries failed',
                description: body.job.last_error ?? 'None of the videos could be summarized.',
                variant: 'destructive',
              }
              : {
                title: 'Video summaries ready',
                description: `${body.job.succeeded_items} summarized${body.job.failed_items > 0 ? `, ${body.job.failed_items} failed` : ''}.`,
              },
          )
        }
      } catch {
        // A dropped poll is not a failed job; the next tick tries again.
      }
    }

    void poll()
    timer = window.setInterval(() => { void poll() }, POLL_INTERVAL_MS)
    return () => {
      disposed = true
      stop()
    }
  }, [jobId, announce])

  /** Summarize one video. Resolves true when the request was accepted. */
  const summarizeVideo = useCallback(async (rawUrl: string): Promise<boolean> => {
    const url = rawUrl.trim()
    if (!url) return false
    setWorking('video')
    setError(null)
    const actionId = crypto.randomUUID()
    try {
      const response = await fetch('/api/meetings/youtube/summary', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-ScholarCal-Action': 'summarize-youtube',
          'X-ScholarCal-Action-Id': actionId,
        },
        credentials: 'include',
        body: JSON.stringify({ intent: 'summarize_youtube', action_id: actionId, url }),
      })
      const body = await response.json().catch(() => ({})) as {
        error?: string
        code?: string
        meeting_id?: string
        job_id?: string
      }

      if (!response.ok) throw new Error(describeYouTubeFailure(body.code, body.error))

      // 202: captions were unavailable, so the worker will transcribe the audio.
      if (response.status === 202 && body.job_id) {
        persistJobId(body.job_id)
        setJobId(body.job_id)
        toast({ title: 'Video queued', description: 'Captions were unavailable, so ScholarCal queued secure audio transcription.' })
        return true
      }

      if (body.meeting_id) announce(body.meeting_id, 'direct')
      toast({ title: 'Summary generated', description: 'Transcript and summary saved.' })
      return true
    } catch (caught) {
      // The toast is transient — the reason has to stay visible next to the
      // control that produced it.
      setError({ kind: 'video', message: caught instanceof Error ? caught.message : 'Unknown error' })
      return false
    } finally {
      setWorking(null)
    }
  }, [announce])

  /** Queue a playlist. Resolves true when the job was created. */
  const summarizePlaylist = useCallback(async (rawUrl: string): Promise<boolean> => {
    const url = rawUrl.trim()
    if (!url) return false
    setWorking('playlist')
    setError(null)
    try {
      const response = await fetch('/api/meetings/youtube/playlist/summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ playlist_url: url, max_items: PLAYLIST_MAX_ITEMS }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string; code?: string; job_id?: string }
      if (!response.ok || !body.job_id) throw new Error(describeYouTubeFailure(body.code, body.error))

      persistJobId(body.job_id)
      setJobId(body.job_id)
      setJobItems([])
      setJob({
        id: body.job_id,
        status: 'queued',
        total_items: 0,
        processed_items: 0,
        succeeded_items: 0,
        failed_items: 0,
      })
      toast({ title: 'Playlist queued', description: 'ScholarCal started processing the playlist in the background.' })
      return true
    } catch (caught) {
      setError({ kind: 'playlist', message: caught instanceof Error ? caught.message : 'Unknown error' })
      return false
    } finally {
      setWorking(null)
    }
  }, [])

  return {
    job,
    jobItems,
    jobRunning: Boolean(job && !isTerminalJobStatus(job.status)),
    working,
    error,
    clearError: () => setError(null),
    summarizeVideo,
    summarizePlaylist,
  }
}
