'use client'

/**
 * PROTECTED SURFACE — read before changing.
 * Invariant: this provider is mounted by the persistent app shell, so an active
 * capture survives navigation between views. Nothing here may stop the recorder
 * or cancel the server session on unmount — that is the bug this exists to fix.
 * Governing requirement(s): MTG-001, MTG-002, MTG-009 (docs/spec/meeting-capture-bots.md)
 * Regression tests: lib/meetings/recordingSession.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.
 *
 * ---
 *
 * The React face of `RecordingSession`.
 *
 * It owns three things the session deliberately does not: the meeting session on
 * the server (start, finalize, cancel, process), the microphone the user picked,
 * and telling them what happened. The session owns bytes; this owns the story.
 *
 * It is mounted in `app/ClientLayout.tsx`, which Next.js keeps alive across
 * route changes inside `(app)`. That single fact is the fix: a recording started
 * on /meetings keeps running on /dashboard, because the thing holding the
 * MediaRecorder never unmounts.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { discardUnsavedRecording } from './discardRecording'
import { useLiveCaptions } from './useLiveCaptions'
import { toast } from '@/components/ui/use-toast'
import { UpgradePaywallDialog } from '@/components/billing/UpgradePaywallDialog'
import { parseUsageLimitPayload, type UsageLimitPayload } from '@/lib/billing/usageLimit'
import { httpAudioChunkUploader } from '@/lib/meetings/audioChunkUploader'
import {
  RecordingSession,
  type RecordingNotice,
  type RecordingSnapshot,
} from '@/lib/meetings/recordingSession'
import {
  describeMicrophoneAvailability,
  describeMicrophoneError,
  describeMicrophoneRisk,
  listSelectableMicrophones,
  resolvePreferredMicrophone,
  type AudioInputDevice,
  type MicrophoneAvailability,
} from '@/lib/meetings/microphoneSelection'

const MIC_STORAGE_KEY = 'scholarcal.meetings.mic_device_id'

/** The last microphone chosen, so the choice survives a reload. */
function readSavedMicrophoneId(): string | null {
  if (typeof window === 'undefined') return null
  try { return window.localStorage.getItem(MIC_STORAGE_KEY) } catch { return null }
}

function saveMicrophoneId(deviceId: string | null): void {
  if (typeof window === 'undefined') return
  try {
    if (deviceId) window.localStorage.setItem(MIC_STORAGE_KEY, deviceId)
    else window.localStorage.removeItem(MIC_STORAGE_KEY)
  } catch { /* a remembered choice is a convenience, not a requirement */ }
}

/**
 * Ask the desktop shell to keep the app awake.
 *
 * macOS App Nap will happily suspend a backgrounded Electron renderer, which is
 * precisely the situation this whole change creates: the user is now expected to
 * leave the recording running while they do something else. Absent in the web
 * build, so every call is optional.
 */
function desktopRecordingBridge(): { begin(): void; end(): void } {
  const bridge = (globalThis as { scholarcal?: { recording?: { begin?: () => void; end?: () => void } } })
    .scholarcal?.recording
  return {
    begin: () => { try { bridge?.begin?.() } catch { /* web build */ } },
    end: () => { try { bridge?.end?.() } catch { /* web build */ } },
  }
}

const IDLE: RecordingSnapshot = {
  phase: 'idle',
  meetingId: null,
  elapsedSeconds: 0,
  micLevel: 0,
  captureWarning: null,
  micNotice: null,
  capturedAudioBytes: 0,
  uploadedChunks: 0,
  failedUploads: 0,
}

export type StartRecordingInput = {
  title?: string
  meetingUrl?: string
}

export type RecordingContextValue = {
  snapshot: RecordingSnapshot
  captions: ReturnType<typeof useLiveCaptions>
  isRecording: boolean
  /** True while a start or stop request is in flight. */
  working: boolean
  elapsedDisplay: string

  /** Already filtered to what is worth offering; the picker renders this directly. */
  selectableMicrophones: AudioInputDevice[]
  /** Why the picker is empty, when it is: no hardware, or no permission yet. */
  microphoneAvailability: MicrophoneAvailability
  /**
   * Prompt for microphone access without starting a recording, so the picker can
   * be filled in before the user commits to capturing anything.
   */
  requestMicrophoneAccess: () => Promise<void>
  selectedMicId: string | null
  selectMicrophone: (deviceId: string | null) => void
  microphoneRisk: string | null
  captureSystemAudio: boolean
  setCaptureSystemAudio: (next: boolean) => void
  refreshMicrophones: () => Promise<void>

  startRecording: (input?: StartRecordingInput) => Promise<string | null>
  pauseRecording: () => void
  resumeRecording: () => void
  stopRecording: () => Promise<void>
  /**
   * Drop a recording whose save failed, at the user's explicit request: cancels
   * the server session and releases the retained audio and leave-page guard.
   */
  discardRecording: () => Promise<void>

  /**
   * Bumped whenever a session finishes settling with the server, so a list view
   * can refresh without the provider knowing that any list exists.
   */
  settledNonce: number
  lastSettledMeetingId: string | null
  /**
   * The note this recording writes into, available from the moment capture
   * starts so it can be typed and drawn in during the meeting.
   */
  activeNoteId: string | null
}

const RecordingContext = createContext<RecordingContextValue | null>(null)

export function useRecording(): RecordingContextValue {
  const value = useContext(RecordingContext)
  if (!value) throw new Error('useRecording must be used inside <RecordingProvider>')
  return value
}

/** Read the recording state without requiring the provider to be present. */
export function useOptionalRecording(): RecordingContextValue | null {
  return useContext(RecordingContext)
}

export function RecordingProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<RecordingSnapshot>(IDLE)
  const [working, setWorking] = useState(false)
  const [microphones, setMicrophones] = useState<AudioInputDevice[]>([])
  const [selectedMicId, setSelectedMicId] = useState<string | null>(null)
  const [captureSystemAudio, setCaptureSystemAudio] = useState(true)
  const [settledNonce, setSettledNonce] = useState(0)
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null)
  const [lastSettledMeetingId, setLastSettledMeetingId] = useState<string | null>(null)
  // PRC-005: a weekly meeting allowance denial opens the upgrade paywall
  // instead of an error toast. Nothing was started, so there is nothing to cancel.
  const [usageLimit, setUsageLimit] = useState<UsageLimitPayload | null>(null)

  const sessionRef = useRef<RecordingSession | null>(null)
  const captions = useLiveCaptions(sessionRef.current, snapshot)
  const captionLedgerRef = useRef(captions.ledger)
  captionLedgerRef.current = captions.ledger
  const stopRef = useRef<(() => Promise<void>) | null>(null)
  // Read inside `start`, which is created once; state would be stale there.
  const captureSystemAudioRef = useRef(captureSystemAudio)
  const selectedMicIdRef = useRef(selectedMicId)
  captureSystemAudioRef.current = captureSystemAudio
  selectedMicIdRef.current = selectedMicId

  const handleNotice = useCallback((notice: RecordingNotice) => {
    switch (notice.kind) {
      case 'recorder_error':
        toast({
          title: 'Recorder error',
          description: 'The browser recorder ran into an error. Please stop and restart recording.',
          variant: 'destructive',
        })
        break
      case 'upload_failed':
        toast({
          title: 'Recording upload issue',
          description: `${notice.message} ScholarCal will retry when you stop.`,
          variant: 'destructive',
        })
        break
      case 'final_chunk_silent':
        toast({
          title: 'Transcription warning',
          description: 'The final audio chunk contained no speech. Earlier transcript segments will still be processed.',
          variant: 'destructive',
        })
        break
      case 'max_duration_reached':
        toast({
          title: 'Recording auto-stopped',
          description: `Maximum recording duration (${notice.hours}h) reached. Summary will be generated.`,
        })
        break
    }
  }, [])

  const getSession = useCallback((): RecordingSession => {
    if (!sessionRef.current) {
      sessionRef.current = new RecordingSession({
        uploader: httpAudioChunkUploader(undefined, {
          captionsFor: (task) => captionLedgerRef.current.forChunk(task, sessionRef.current?.recordingOriginMs ?? 0),
        }),
        notify: handleNotice,
        onMaxDurationReached: () => { void stopRef.current?.() },
      })
      sessionRef.current.subscribe(setSnapshot)
    }
    return sessionRef.current
  }, [handleNotice])

  // ── microphones ────────────────────────────────────────────────────────────

  const refreshMicrophones = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const inputs = devices
        .filter((device) => device.kind === 'audioinput')
        .map((device) => ({ deviceId: device.deviceId, label: device.label, groupId: device.groupId }))
      setMicrophones(inputs)
      setSelectedMicId((current) => resolvePreferredMicrophone(inputs, current ?? readSavedMicrophoneId()))
    } catch {
      // Enumeration is a convenience; recording still works on the default.
    }
  }, [])

  useEffect(() => {
    void refreshMicrophones()
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return
    // Plugging in a headset mid-session should change what the picker offers.
    const onChange = () => { void refreshMicrophones() }
    navigator.mediaDevices.addEventListener?.('devicechange', onChange)
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', onChange)
  }, [refreshMicrophones])

  const selectMicrophone = useCallback((deviceId: string | null) => {
    setSelectedMicId(deviceId)
    saveMicrophoneId(deviceId)
  }, [])

  /**
   * Ask for access purely to populate the picker.
   *
   * Browsers withhold device ids and labels until a page has been granted
   * access, and permission is per-origin — so a dev server, or a first visit,
   * shows an empty picker even with a microphone plugged in. Opening a stream
   * and immediately closing it is the only way to learn what is available.
   */
  const requestMicrophoneAccess = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // Held only long enough for the browser to record the grant.
      stream.getTracks().forEach((track) => track.stop())
      await refreshMicrophones()
    } catch (error) {
      toast({
        title: 'Microphone unavailable',
        description: describeMicrophoneError(error),
        variant: 'destructive',
      })
    }
  }, [refreshMicrophones])

  const selectableMicrophones = useMemo(() => listSelectableMicrophones(microphones), [microphones])
  const microphoneAvailability = useMemo(() => describeMicrophoneAvailability(microphones), [microphones])
  const microphoneRisk = useMemo(
    () => describeMicrophoneRisk(selectableMicrophones.find((device) => device.deviceId === selectedMicId)),
    [selectableMicrophones, selectedMicId],
  )

  // ── the server session ─────────────────────────────────────────────────────

  const settle = useCallback((meetingId: string | null) => {
    setLastSettledMeetingId(meetingId)
    setSettledNonce((nonce) => nonce + 1)
  }, [])

  const cancelServerSession = useCallback(async (meetingId: string, keepalive = false) => {
    await fetch(`/api/meetings/${meetingId}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      keepalive,
      body: JSON.stringify({
        finalize: false,
        generate_summary: false,
        generate_recommendations: false,
        client_will_process: true,
      }),
    }).catch(() => null)
  }, [])

  const startRecording = useCallback(async (input: StartRecordingInput = {}): Promise<string | null> => {
    const session = getSession()
    if (session.isActive) {
      toast({ title: 'Already recording', description: 'Stop the current recording before starting another.' })
      return session.activeMeetingId
    }

    let createdMeetingId: string | null = null
    setWorking(true)
    try {
      const response = await fetch('/api/meetings/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: input.title ?? `Meeting ${new Date().toLocaleString()}`,
          participants: [],
          source: 'manual',
          meeting_url: input.meetingUrl?.trim() || undefined,
          capture: {
            audio: true,
            screen: false,
            system_audio: captureSystemAudioRef.current,
            ...(selectedMicIdRef.current ? { mic_device_id: selectedMicIdRef.current } : {}),
          },
          context: { workspace: 'personal', tags: [] },
          consent: { user_confirmed_recording: true, disclaimer_version: 'v1' },
        }),
      })

      const body = await response.json().catch(() => ({})) as {
        data?: { meeting_id?: string | null; note_id?: string | null }
        error?: string
      }
      const reachedLimit = response.ok ? null : parseUsageLimitPayload(body)
      if (reachedLimit) {
        setUsageLimit(reachedLimit)
        return null
      }
      if (!response.ok) throw new Error(body.error ?? 'Failed to start meeting')
      const meetingId = body.data?.meeting_id
      if (!meetingId) throw new Error('Meeting started but no ID returned')
      createdMeetingId = meetingId

      await session.start({
        meetingId,
        micDeviceId: selectedMicIdRef.current,
        captureSystemAudio: captureSystemAudioRef.current,
      })

      // Capture is live and owned by the session now. Nothing after this point
      // may cancel it.
      createdMeetingId = null
      setActiveNoteId(body.data?.note_id ?? null)
      desktopRecordingBridge().begin()
      // Labels are withheld until permission is granted, so the picker only
      // fills in properly once a stream has been opened at least once.
      void refreshMicrophones()
      toast({ title: 'Recording started', description: 'Recording continues while you use the rest of ScholarCal.' })
      settle(meetingId)
      return meetingId
    } catch (error) {
      if (createdMeetingId) await cancelServerSession(createdMeetingId)
      settle(createdMeetingId)
      toast({
        title: 'Could not start recording',
        description: error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      })
      return null
    } finally {
      setWorking(false)
    }
  }, [cancelServerSession, getSession, refreshMicrophones, settle])

  const stopRecording = useCallback(async () => {
    const session = sessionRef.current
    if (!session || !session.isActive) return
    const meetingId = session.activeMeetingId
    if (!meetingId) return

    let serverStopped = false
    setWorking(true)
    try {
      const summary = await session.stop()
      desktopRecordingBridge().end()

      if (summary.capturedAudioBytes === 0) {
        await cancelServerSession(meetingId)
        session.reset()
        setActiveNoteId(null)
        settle(meetingId)
        throw new Error('The browser produced no meeting audio. The empty session was canceled; check the selected microphone and try again.')
      }

      const response = await fetch(`/api/meetings/${meetingId}/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          finalize: true,
          generate_summary: true,
          generate_recommendations: true,
          client_will_process: true,
        }),
      })
      const body = await response.json().catch(() => ({})) as { error?: string; code?: string }

      if (!response.ok) {
        if (body.code === 'MEETING_TRANSCRIPT_EMPTY') {
          session.reset()
          setActiveNoteId(null)
          settle(meetingId)
          toast({
            title: 'No transcript was captured',
            description: body.error ?? 'The meeting was closed without a transcript. Check the selected microphone and try again.',
            variant: 'destructive',
          })
          return
        }
        throw new Error(body.error ?? 'Failed to stop meeting')
      }

      // The server has durably accepted finalization. Clear the session identity
      // before anything else can fail, so nothing downstream can cancel a
      // meeting that was saved.
      serverStopped = true
      const minutes = Math.floor(summary.uploadedChunks)
      session.reset()
      setActiveNoteId(null)
      settle(meetingId)
      toast({
        title: 'Recording stopped',
        description: `${minutes > 0 ? `${minutes} segment${minutes === 1 ? '' : 's'} captured. ` : ''}Generating summary…`,
      })

      // Explicit and synchronous, which is far more reliable than the
      // fire-and-forget in the stop route.
      try {
        const processResponse = await fetch(`/api/meetings/${meetingId}/process`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ generate_summary: true, generate_recommendations: true, extract_action_items: true }),
        })
        if (processResponse.ok) {
          toast({ title: 'Summary ready', description: 'AI summary, recommendations, and action items generated.' })
        } else {
          const processBody = await processResponse.json().catch(() => ({})) as { error?: string }
          toast({
            title: 'Summary generation failed',
            description: processBody.error ?? 'Try the "Generate Summary" button on the meeting card.',
            variant: 'destructive',
          })
        }
      } catch {
        toast({ title: 'Summary pending', description: 'Could not generate summary right now. Try the "Generate Summary" button later.' })
      }
      settle(meetingId)
    } catch (error) {
      // Audio saved but finalize refused or unreachable: surface Retry save
      // rather than leaving a "Recording" pill stuck in `stopping` (MTG-022).
      if (!serverStopped) sessionRef.current?.markSaveFailed()
      const retryable = !serverStopped && (sessionRef.current?.getSnapshot().capturedAudioBytes ?? 0) > 0
      toast({
        title: serverStopped
          ? 'Recording saved, but refresh failed'
          : retryable ? 'Recording save needs retry' : 'Could not stop recording',
        description: retryable
          ? `${error instanceof Error ? error.message : 'The recording could not be saved.'} Your captured audio is retained in this tab; click Retry save.`
          : error instanceof Error ? error.message : 'Unknown error',
        variant: 'destructive',
      })
    } finally {
      setWorking(false)
    }
  }, [cancelServerSession, settle])

  stopRef.current = stopRecording

  const discardRecording = useCallback(async () => {
    const session = sessionRef.current
    if (!session?.isActive) return
    setWorking(true)
    try {
      const meetingId = await discardUnsavedRecording(session, (id) => cancelServerSession(id))
      desktopRecordingBridge().end()
      setActiveNoteId(null)
      if (meetingId) settle(meetingId)
    } finally {
      setWorking(false)
    }
  }, [cancelServerSession, settle])

  const pauseRecording = useCallback(() => { sessionRef.current?.pause() }, [])
  const resumeRecording = useCallback(() => { sessionRef.current?.resume() }, [])

  // ── unload ─────────────────────────────────────────────────────────────────

  // Leaving the app is the only navigation that still ends a capture. In-memory
  // blob retries die with the document, so a session left `processing` with no
  // final audio would be worse than a cancelled one.
  useEffect(() => {
    if (snapshot.phase === 'idle') return

    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = 'Recording in progress — are you sure you want to leave? Your meeting will not be summarized.'
    }
    const cancelOnUnload = () => {
      const session = sessionRef.current
      const meetingId = session?.activeMeetingId
      session?.dispose()
      if (meetingId) void cancelServerSession(meetingId, true)
    }

    window.addEventListener('beforeunload', warn)
    // `pagehide` rather than `unload`: it is the one that fires reliably on
    // mobile Safari and when a tab is discarded.
    window.addEventListener('pagehide', cancelOnUnload)
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('pagehide', cancelOnUnload)
    }
  }, [snapshot.phase, cancelServerSession])

  const elapsedDisplay = useMemo(() => {
    const minutes = Math.floor(snapshot.elapsedSeconds / 60).toString().padStart(2, '0')
    const seconds = (snapshot.elapsedSeconds % 60).toString().padStart(2, '0')
    return `${minutes}:${seconds}`
  }, [snapshot.elapsedSeconds])

  const value = useMemo<RecordingContextValue>(() => ({
    snapshot, captions,
    isRecording: snapshot.phase !== 'idle',
    working,
    elapsedDisplay,
    selectableMicrophones,
    microphoneAvailability,
    requestMicrophoneAccess,
    selectedMicId,
    selectMicrophone,
    microphoneRisk,
    captureSystemAudio,
    setCaptureSystemAudio,
    refreshMicrophones,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    discardRecording,
    settledNonce,
    lastSettledMeetingId,
    activeNoteId,
  }), [
    snapshot, captions, working, elapsedDisplay, selectableMicrophones, microphoneAvailability,
    requestMicrophoneAccess, selectedMicId, selectMicrophone,
    microphoneRisk, captureSystemAudio, refreshMicrophones, startRecording,
    pauseRecording, resumeRecording, stopRecording, discardRecording, settledNonce, lastSettledMeetingId,
    activeNoteId,
  ])

  return (
    <RecordingContext.Provider value={value}>
      {children}
      <UpgradePaywallDialog limit={usageLimit} onOpenChange={(open) => { if (!open) setUsageLimit(null) }} />
    </RecordingContext.Provider>
  )
}
