import { useCallback, useEffect, useRef, useState } from 'react'
import {
  discardMeetingRecording,
  finishMeetingRecording,
  startMeetingRecording,
  type MeetingRecordingSession,
} from '../lib/meetings'
import type { LiveTranscriptState } from '../lib/liveTranscript'
import { recorderSupported } from '../lib/audioRecorder'
import { recordingActivityInput, syncRecordingActivity } from '../lib/recordingActivity'
import { ApiError } from '../lib/api'
import { parseUsageLimitPayload, type UsageLimitPayload } from '../../../lib/billing/usageLimit'

/**
 * Recording a meeting, from whichever screen offers it.
 *
 * The controls lived inside the Assistant screen, and the Meetings tab could
 * only send you there — worse, its own record button rendered solely in the
 * empty state, so it disappeared the moment you had one meeting. Recording
 * belongs to the Meetings screen, but the Assistant keeps its pill, so the
 * session has to be owned somewhere both can reach without either one holding
 * the other's state.
 */
export type MeetingRecorder = {
  /** The device can actually capture audio here. */
  supported: boolean
  session: MeetingRecordingSession | null
  /** Seconds since recording began, for the timer. */
  elapsed: number
  /** A start or stop is in flight; the control must not be pressed twice. */
  busy: boolean
  error: string | null
  /** Capture ended but the upload did not finish; pressing again retries it. */
  finishFailed: boolean
  /** iOS is holding the microphone (app backgrounded, locked, a call); nothing is being captured right now. */
  interrupted: boolean
  /** Capture was interrupted at least once, so the transcript has a gap. */
  hadInterruption: boolean
  /** What the streaming transcriber has heard so far, if it is running. */
  live: LiveTranscriptState | null
  /** Set when the plan's recording allowance is spent. */
  usageLimit: UsageLimitPayload | null
  toggle: () => Promise<'started' | 'stopped' | 'failed'>
  /** Give up on a recording whose upload will not complete. */
  discard: () => void
  dismissUsageLimit: () => void
  clearError: () => void
}

export function formatElapsed(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function useMeetingRecorder(): MeetingRecorder {
  const [session, setSession] = useState<MeetingRecordingSession | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [busy, setBusy] = useState(false)
  const [finishFailed, setFinishFailed] = useState(false)
  const [interrupted, setInterrupted] = useState(false)
  const [hadInterruption, setHadInterruption] = useState(false)
  const [live, setLive] = useState<LiveTranscriptState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [usageLimit, setUsageLimit] = useState<UsageLimitPayload | null>(null)
  // Recorder support is a device capability, not state; probe it once.
  const supportedRef = useRef<boolean | null>(null)
  if (supportedRef.current === null) supportedRef.current = recorderSupported()

  useEffect(() => {
    // A frozen timer is the signal that capture has ended and only the upload
    // is outstanding.
    if (!session || finishFailed) return
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - session.startedAtMs) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [session, finishFailed])

  // IOS-011: mirror the recorder on the Lock Screen and Dynamic Island. With no
  // session (including at launch) it ends any activity a killed app left behind.
  // WKWebView cannot capture while the app is backgrounded or the phone is
  // locked, so the island shows "paused" for as long as the page is hidden.
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden')
  useEffect(() => {
    const onVisibility = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])
  // Capture has stopped once a save fails, so the unsaved length is fixed at
  // that moment and must not grow on later visibility changes.
  const failedAtRef = useRef<number | null>(null)
  if (!finishFailed) failedAtRef.current = null
  else if (failedAtRef.current === null) failedAtRef.current = Date.now()
  useEffect(() => {
    void syncRecordingActivity(recordingActivityInput(session, finishFailed, failedAtRef.current ?? Date.now(), hidden))
  }, [session, finishFailed, hidden])

  const toggle = useCallback(async (): Promise<'started' | 'stopped' | 'failed'> => {
    if (busy) return 'failed'
    setBusy(true)
    setError(null)
    try {
      if (session) {
        // The session is kept until the upload actually succeeds. An earlier
        // version cleared it first, so that when the last segments failed to
        // upload — on hotel wifi, at the end of a long lecture — the handle
        // needed to retry was already gone and the audio was lost for good.
        // `finishFailed` freezes the timer so nothing implies we are still
        // capturing, while leaving something to press again.
        await finishMeetingRecording(session)
        setSession(null)
        setElapsed(0)
        setFinishFailed(false)
        setInterrupted(false)
        setHadInterruption(false)
        setLive(null)
        return 'stopped'
      }
      setLive({ committed: [], partial: '' })
      const started = await startMeetingRecording({
        onTranscript: setLive,
        // Live transcription failing is not a recording failure — the segments
        // are still uploading — so it is reported without setting `error`,
        // which would read as "the recording broke".
        onUnavailable: () => setLive(null),
      }, {
        onInterrupted: () => { setInterrupted(true); setHadInterruption(true) },
        onResumed: () => setInterrupted(false),
      })
      setSession(started)
      setElapsed(0)
      setFinishFailed(false)
      setInterrupted(false)
      setHadInterruption(false)
      setUsageLimit(null)
      return 'started'
    } catch (cause) {
      const reachedLimit = cause instanceof ApiError ? parseUsageLimitPayload(cause.payload) : null
      if (reachedLimit) setUsageLimit(reachedLimit)
      else setError(cause instanceof Error ? cause.message : 'Meeting recording failed.')
      // Only a failed *stop* leaves something to retry; a failed start has no
      // session to keep.
      if (session) setFinishFailed(true)
      return 'failed'
    } finally {
      setBusy(false)
    }
  }, [busy, session])

  /**
   * Abandons a recording whose upload keeps failing.
   *
   * Without this a tester who cannot get back online is stuck with a recorder
   * that will not clear, and no way to start the next meeting.
   */
  const discard = useCallback(() => {
    // Cancel the server session and release the microphone. Clearing only
    // local state left the meeting `recording` on the server forever (MTG-022).
    if (session) void discardMeetingRecording(session).catch(() => undefined)
    setSession(null)
    setInterrupted(false)
    setHadInterruption(false)
    setElapsed(0)
    setFinishFailed(false)
    setError(null)
    setLive(null)
  }, [session])

  return {
    supported: supportedRef.current ?? false,
    session,
    elapsed,
    busy,
    error,
    finishFailed,
    interrupted,
    hadInterruption,
    live,
    usageLimit,
    toggle,
    discard,
    dismissUsageLimit: () => setUsageLimit(null),
    clearError: () => setError(null),
  }
}
