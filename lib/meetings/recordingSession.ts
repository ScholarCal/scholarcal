/**
 * PROTECTED SURFACE — read before changing.
 * Invariant: an active capture survives navigation between application views.
 * Only an explicit stop, the maximum-duration auto-stop, or the document being
 * unloaded may end one. Session status shown to the user comes from persisted
 * session state, never from optimistic client state.
 * Governing requirement(s): MTG-001, MTG-002, MTG-009 (docs/spec/meeting-capture-bots.md)
 * Regression tests: lib/meetings/recordingSession.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.
 *
 * ---
 *
 * The audio capture lifecycle, extracted from the meetings page.
 *
 * It lived inside `MeetingsPage` as thirty refs and a dozen `useState`s, which
 * had two consequences. The first is that leaving the page ended the recording:
 * React unmounted the component, the cleanup effect stopped the tracks and
 * POSTed a cancellation, and a lecture ended because someone opened their
 * calendar. The second is that none of it could be tested — the chunk cycle, the
 * upload retry chain, and the stop ordering were closures over component state,
 * reachable only by rendering the page.
 *
 * So this is a plain object. It owns the MediaRecorder, the audio graph, the
 * chunk cycle, the samplers, and the serialized upload queue; it reports state
 * through an observer; and it takes its collaborators as interfaces, so a test
 * drives a whole recording with a fake recorder and a hand-advanced clock.
 *
 * What it deliberately does NOT own: the meeting session on the server. Starting
 * and finalizing a session, generating artifacts, and telling the user about any
 * of it belong to the caller. This class is about bytes.
 */

import { retryDelayMs } from './audioSegmentLease'
import {
  averageLevel,
  buildMeetingAudioGraph,
  type AudioGraphInput,
  type MeetingAudioGraph,
} from './audioGraph'
import { decideChunkUpload, describeSilentRecording } from './chunkUploadPolicy'
import {
  describeMicrophoneError,
  isMissingDeviceError,
  microphoneConstraint,
} from './microphoneSelection'
import { intervalClock, workerClock, type SessionClock } from './recordingTimer'

/** 60s balances transcript freshness against API cost (a 2h meeting ≈ 120 calls). */
export const CHUNK_INTERVAL_MS = 60_000
export const MAX_RECORDING_SECONDS = 3 * 60 * 60
/** Enough attempts to outlast a lease left by a timed-out request, without turning an outage into a silent stall. */
export const AUDIO_CLAIM_RETRY_ATTEMPTS = 3

const SILENCE_SAMPLE_MS = 500
const LEVEL_SAMPLE_MS = 100
const SILENCE_THRESHOLD = 3
/** Below this a flushed container is header and little else, so it is not worth a request. */
const MIN_CHUNK_BYTES = 1000

export type PendingAudioUpload = {
  meetingId: string
  blob: Blob
  mimeType: string
  segmentIndex: number
  peakInputLevel?: number
  completed: boolean
  startedAtMs: number
  endedAtMs: number
}

export type AudioUploadResult = {
  /** False when the server accepted the audio but found no speech in it. */
  transcribed?: boolean
}

export interface AudioChunkUploader {
  upload(task: PendingAudioUpload): Promise<AudioUploadResult>
}

/**
 * Every browser API the session touches, in one injectable surface.
 *
 * Segregated from the session itself so tests never need a DOM, and so the
 * Electron and web builds could differ here without the lifecycle knowing.
 */
export interface MediaCaptureFactory {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>
  getDisplayMedia(constraints: MediaStreamConstraints): Promise<MediaStream>
  buildGraph(input: AudioGraphInput): Promise<MeetingAudioGraph>
  createRecorder(stream: MediaStream, options?: MediaRecorderOptions): MediaRecorder
  isTypeSupported(mimeType: string): boolean
}

export type RecordingPhase =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'paused'
  | 'stopping'
  /** Audio was captured but could not be saved; the blobs are still held in memory. */
  | 'needs_retry'

export type RecordingSnapshot = {
  phase: RecordingPhase
  meetingId: string | null
  elapsedSeconds: number
  micLevel: number
  /** Set while a recording appears to be capturing nothing, so the user finds out during the meeting. */
  captureWarning: string | null
  /** Set when capture had to fall back — a missing device, or a mix that could not run. */
  micNotice: string | null
  capturedAudioBytes: number
  uploadedChunks: number
  failedUploads: number
}

export type RecordingNotice =
  | { kind: 'recorder_error' }
  | { kind: 'upload_failed'; message: string }
  | { kind: 'final_chunk_silent' }
  | { kind: 'max_duration_reached'; hours: number }

export type StopSummary = {
  capturedAudioBytes: number
  uploadedChunks: number
  failedUploads: number
}

export type StartInput = {
  meetingId: string
  micDeviceId?: string | null
  captureSystemAudio?: boolean
}

export interface RecordingSessionDeps {
  uploader: AudioChunkUploader
  media?: MediaCaptureFactory
  /** Drives the chunk cycle, the elapsed clock, and the silence sampler. */
  clock?: SessionClock
  /** The visual level meter only; it has no bearing on what is uploaded. */
  levelClock?: SessionClock
  notify?: (notice: RecordingNotice) => void
  now?: () => number
  /** Called when the maximum recording duration is reached; the caller performs the stop. */
  onMaxDurationReached?: () => void
}

/** The browser's real media APIs. */
export function browserMediaFactory(): MediaCaptureFactory {
  return {
    getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    getDisplayMedia: (constraints) => navigator.mediaDevices.getDisplayMedia(constraints),
    buildGraph: (input) => buildMeetingAudioGraph(input),
    createRecorder: (stream, options) =>
      options ? new MediaRecorder(stream, options) : new MediaRecorder(stream),
    isTypeSupported: (mimeType) => MediaRecorder.isTypeSupported(mimeType),
  }
}

const IDLE_SNAPSHOT: RecordingSnapshot = {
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

export class RecordingSession {
  private readonly deps: Required<Pick<RecordingSessionDeps, 'uploader'>> & RecordingSessionDeps
  private readonly media: MediaCaptureFactory
  private readonly clock: SessionClock
  private readonly levelClock: SessionClock
  private readonly now: () => number

  private snapshot: RecordingSnapshot = { ...IDLE_SNAPSHOT }
  private readonly subscribers = new Set<(snapshot: RecordingSnapshot) => void>()

  private recorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private graph: MeetingAudioGraph | null = null
  private analyser: AnalyserNode | null = null
  private mimeType = 'audio/webm'

  private cancelCycle: (() => void) | null = null
  private cancelElapsed: (() => void) | null = null
  private cancelSilenceSampler: (() => void) | null = null
  private cancelLevelSampler: (() => void) | null = null

  /** Serializes uploads so segments reach the server in order. */
  private uploadChain: Promise<void> = Promise.resolve()
  private failedUploads: PendingAudioUpload[] = []

  private chunkIndex = 0
  private chunkStartMs: number | null = null
  private originMs = 0
  private isStopping = false
  private hadSpeechInChunk = false
  private peakInputLevel = 0
  /**
   * Whether the level meter has ever registered sound. Until it has, its silence
   * readings mean nothing and must not be allowed to gate uploads — a deaf meter
   * once discarded an entire 23-minute recording.
   */
  private analyserProven = false
  private consecutiveSilentChunks = 0

  constructor(deps: RecordingSessionDeps) {
    this.deps = deps
    this.media = deps.media ?? browserMediaFactory()
    this.clock = deps.clock ?? workerClock()
    this.levelClock = deps.levelClock ?? intervalClock()
    this.now = deps.now ?? (() => Date.now())
  }

  // ── observation ────────────────────────────────────────────────────────────

  getSnapshot(): RecordingSnapshot {
    return this.snapshot
  }

  subscribe(listener: (snapshot: RecordingSnapshot) => void): () => void {
    this.subscribers.add(listener)
    return () => { this.subscribers.delete(listener) }
  }

  get isActive(): boolean {
    return this.snapshot.phase !== 'idle'
  }

  /** The session the server knows about, or null. Used to cancel on unload. */
  get captionStream(): MediaStream | null {
    return this.snapshot.phase === 'recording' ? this.stream : null
  }

  /** Wall-clock ms the chunk offsets are measured from; 0 before recording starts. */
  get recordingOriginMs(): number {
    return this.originMs
  }

  get activeMeetingId(): string | null {
    return this.snapshot.meetingId
  }

  private patch(changes: Partial<RecordingSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...changes }
    for (const listener of [...this.subscribers]) {
      try { listener(this.snapshot) } catch { /* one bad subscriber must not stop the recording */ }
    }
  }

  private notify(notice: RecordingNotice): void {
    try { this.deps.notify?.(notice) } catch { /* notification is not load-bearing */ }
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  /**
   * Open capture and begin cycling chunks.
   *
   * Throws with a message fit to show the user if capture cannot be opened, and
   * leaves nothing running when it does.
   */
  async start(input: StartInput): Promise<void> {
    if (this.isActive) throw new Error('A recording is already in progress.')

    this.patch({ ...IDLE_SNAPSHOT, phase: 'starting', meetingId: input.meetingId })

    try {
      await this.openCapture(input)
    } catch (error) {
      this.teardownMedia()
      this.patch({ ...IDLE_SNAPSHOT })
      throw error
    }

    this.patch({ phase: 'recording' })
  }

  private async openCapture(input: StartInput): Promise<void> {
    // Step 1: system audio, unless the user has said there is nothing to capture.
    // Most browsers require video:true, so minimal video is requested and its
    // track stopped immediately.
    let systemStream: MediaStream | null = null
    if (input.captureSystemAudio) {
      try {
        systemStream = await this.media.getDisplayMedia({
          video: { width: 1, height: 1, frameRate: 1 },
          audio: true,
        })
        systemStream.getVideoTracks().forEach((track) => track.stop())
      } catch {
        // Cancelled, or the browser cannot do audio-only display capture.
        // Mic-only still records.
        systemStream = null
      }
    }

    // Step 2: the microphone the user actually chose. `exact` fails loudly when
    // that device is gone, which is the point — falling through to a different
    // microphone silently is how a recording captures the wrong thing. One retry
    // on the system default so a stale saved choice cannot block recording.
    const openMicrophone = (deviceId: string | null) => this.media.getUserMedia({
      audio: microphoneConstraint({ deviceId, echoCancellation: !systemStream }),
    })

    let micStream: MediaStream
    try {
      micStream = await openMicrophone(input.micDeviceId ?? null)
    } catch (micError) {
      let opened: MediaStream | null = null
      if (input.micDeviceId && isMissingDeviceError(micError)) {
        try {
          opened = await openMicrophone(null)
          this.patch({ micNotice: 'That microphone is no longer available — recording from the system default instead.' })
        } catch {
          // Fall through to the original failure: the retry failing too means
          // there is no microphone at all, not that one device went away.
        }
      }
      if (!opened) {
        systemStream?.getTracks().forEach((track) => track.stop())
        throw new Error(describeMicrophoneError(micError))
      }
      micStream = opened
    }

    // Step 3: the graph. The analyser hangs off the source nodes rather than the
    // mixed destination stream — routing a destination's stream back into the
    // context that produced it reads as silence.
    let graph: MeetingAudioGraph
    try {
      graph = await this.media.buildGraph({ micStream, systemStream })
    } catch (error) {
      // Nothing owns these streams yet, so teardown cannot reach them (MTG-021).
      micStream.getTracks().forEach((track) => track.stop())
      systemStream?.getTracks().forEach((track) => track.stop())
      throw error
    }
    if (graph.degradedToMicOnly) {
      this.patch({ micNotice: 'Could not capture this computer’s audio — recording from the microphone only.' })
      systemStream = null
    }

    const recordingStream = graph.recordingStream
    const preferred = this.media.isTypeSupported('audio/webm') ? 'audio/webm' : ''

    let recorder: MediaRecorder
    try {
      recorder = preferred
        ? this.media.createRecorder(recordingStream, { mimeType: preferred })
        : this.media.createRecorder(recordingStream)
    } catch (error) {
      recordingStream.getTracks().forEach((track) => track.stop())
      micStream.getTracks().forEach((track) => track.stop())
      graph.dispose()
      throw error
    }

    this.graph = graph
    this.analyser = graph.analyser
    this.stream = recordingStream
    this.recorder = recorder
    this.mimeType = recorder.mimeType || 'audio/webm'

    const startedAt = this.now()
    this.chunkIndex = 0
    this.chunkStartMs = startedAt
    this.originMs = startedAt
    this.isStopping = false
    this.hadSpeechInChunk = false
    this.peakInputLevel = 0
    this.analyserProven = false
    this.consecutiveSilentChunks = 0
    this.uploadChain = Promise.resolve()
    this.failedUploads = []
    this.patch({ capturedAudioBytes: 0, uploadedChunks: 0, failedUploads: 0, captureWarning: null })

    this.wireRecorder(recorder, input.meetingId)
    this.startSamplers(graph)
    recorder.start()
    this.startCycles()
  }

  /**
   * The stop/restart cycle.
   *
   * `timeslice` is not used: fragments after the first lack a WebM container
   * header and the transcription API rejects them with a 400. Stopping the
   * recorder flushes a complete file, and `onstop` restarts it.
   */
  private wireRecorder(recorder: MediaRecorder, meetingId: string): void {
    const pending: Blob[] = []

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) pending.push(event.data)
    }

    recorder.onstop = () => {
      if (pending.length > 0) {
        const complete = new Blob(pending.splice(0), { type: this.mimeType })
        if (complete.size >= MIN_CHUNK_BYTES || this.isStopping) {
          this.enqueueChunk(meetingId, complete, this.isStopping)
        }
      }

      if (!this.isStopping && this.stream?.active) {
        try { recorder.start() } catch { /* the stream may have ended */ }
      }
    }

    recorder.onerror = () => this.notify({ kind: 'recorder_error' })
  }

  private startSamplers(graph: MeetingAudioGraph): void {
    const analyser = graph.analyser
    const context = graph.context

    const silenceBuffer = new Uint8Array(analyser.frequencyBinCount)
    this.cancelSilenceSampler = this.clock.every(SILENCE_SAMPLE_MS, () => {
      // A context that is not running produces digital silence through its
      // destination. Treating that as "speech" keeps the upload gate open, so a
      // broken graph loses nothing beyond the cost of transcribing quiet audio.
      if (context.state !== 'running') {
        this.hadSpeechInChunk = true
        return
      }
      const level = averageLevel(analyser, silenceBuffer)
      this.peakInputLevel = Math.max(this.peakInputLevel, Math.round(level))
      if (level >= SILENCE_THRESHOLD) {
        this.hadSpeechInChunk = true
        this.analyserProven = true
      }
    })

    const levelBuffer = new Uint8Array(analyser.frequencyBinCount)
    this.cancelLevelSampler = this.levelClock.every(LEVEL_SAMPLE_MS, () => {
      if (context.state !== 'running') return
      analyser.getByteFrequencyData(levelBuffer as Uint8Array<ArrayBuffer>)
      let total = 0
      for (const value of levelBuffer) total += value
      const average = levelBuffer.length === 0 ? 0 : total / levelBuffer.length
      // Typical speech averages 30-50, so ×3 fills the meter without clipping.
      this.patch({ micLevel: Math.min(100, Math.round(average * 3)) })
    })
  }

  private startCycles(): void {
    this.cancelCycle = this.clock.every(CHUNK_INTERVAL_MS, () => {
      const recorder = this.recorder
      if (recorder && recorder.state === 'recording' && !this.isStopping) {
        recorder.stop()
      }
    })

    let elapsed = 0
    this.cancelElapsed = this.clock.every(1000, () => {
      if (this.snapshot.phase !== 'recording') return
      elapsed += 1
      this.patch({ elapsedSeconds: elapsed })
      if (elapsed >= MAX_RECORDING_SECONDS) {
        this.notify({ kind: 'max_duration_reached', hours: MAX_RECORDING_SECONDS / 3600 })
        this.deps.onMaxDurationReached?.()
      }
    })
  }

  pause(): void {
    const recorder = this.recorder
    if (!recorder || recorder.state !== 'recording') return
    recorder.pause()
    this.patch({ phase: 'paused' })
  }

  resume(): void {
    const recorder = this.recorder
    if (!recorder || recorder.state !== 'paused') return
    recorder.resume()
    this.patch({ phase: 'recording' })
  }

  // ── uploading ──────────────────────────────────────────────────────────────

  /**
   * Decide whether a flushed chunk is worth sending, then queue it.
   *
   * Silent chunks are skipped so the transcriber does not hallucinate sentences
   * out of near-silence — but the rule has a floor, because a gate with no floor
   * discarded a whole recording on 2026-08-23. See `chunkUploadPolicy.ts`.
   */
  private enqueueChunk(meetingId: string, blob: Blob, completed: boolean): void {
    if (blob.size === 0) return

    const decision = decideChunkUpload({
      byteSize: blob.size,
      hadSpeech: this.hadSpeechInChunk,
      isFinal: completed,
      hasAnalyser: Boolean(this.analyser),
      consecutiveSilentChunks: this.consecutiveSilentChunks,
      uploadedChunks: this.snapshot.uploadedChunks,
      analyserHasEverDetectedSpeech: this.analyserProven,
    })

    if (!decision.upload) {
      this.consecutiveSilentChunks += 1
      this.patch({
        captureWarning: describeSilentRecording({
          consecutiveSilentChunks: this.consecutiveSilentChunks,
          uploadedChunks: this.snapshot.uploadedChunks,
        }),
      })
      this.chunkIndex += 1
      this.chunkStartMs = this.now()
      this.hadSpeechInChunk = false
      this.peakInputLevel = 0
      return
    }

    this.consecutiveSilentChunks = 0
    this.hadSpeechInChunk = false

    const segmentIndex = this.chunkIndex
    this.chunkIndex += 1
    const peakForChunk = this.peakInputLevel
    this.peakInputLevel = 0

    const nowMs = this.now()
    const origin = this.originMs || nowMs
    const task: PendingAudioUpload = {
      meetingId,
      blob,
      mimeType: this.mimeType,
      segmentIndex,
      completed,
      startedAtMs: (this.chunkStartMs ?? nowMs) - origin,
      endedAtMs: nowMs - origin,
      peakInputLevel: peakForChunk,
    }
    this.chunkStartMs = nowMs

    this.patch({
      captureWarning: null,
      uploadedChunks: this.snapshot.uploadedChunks + 1,
      capturedAudioBytes: this.snapshot.capturedAudioBytes + blob.size,
    })

    // Each failure is retained as a Blob-backed task. The chain resolves after
    // recording the failure so later chunks can still upload; stop() retries
    // every retained task before the caller finalizes the meeting.
    this.uploadChain = this.uploadChain
      .then(() => this.uploadOne(task))
      .catch((error) => {
        this.failedUploads.push(task)
        this.patch({ failedUploads: this.failedUploads.length })
        this.notify({
          kind: 'upload_failed',
          message: error instanceof Error ? error.message : 'Could not upload a recording chunk.',
        })
      })
  }

  private async uploadOne(task: PendingAudioUpload): Promise<void> {
    let result: AudioUploadResult = {}

    for (let attempt = 0; attempt <= AUDIO_CLAIM_RETRY_ATTEMPTS; attempt += 1) {
      try {
        result = await this.deps.uploader.upload(task)
        break
      } catch (error) {
        // A held claim lease is the one failure worth waiting out: the previous
        // attempt may simply have been killed mid-transcription (MTG-003).
        const wait = leaseRetryDelay(error, attempt)
        if (wait === null || attempt === AUDIO_CLAIM_RETRY_ATTEMPTS) throw error
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }

    if (task.completed && result.transcribed === false) {
      this.notify({ kind: 'final_chunk_silent' })
    }
  }

  /**
   * Wait for every chunk queued so far to finish uploading.
   *
   * `stop()` does this before reporting what was captured. It is public because
   * a caller that needs the server to be up to date — a test, or a retry
   * affordance — otherwise has no way to know when the queue is idle.
   */
  async flushUploads(): Promise<void> {
    await this.uploadChain
  }

  /** Retry every chunk that failed, keeping the ones that fail again. */
  async retryFailedUploads(): Promise<void> {
    const retrying = this.failedUploads.splice(0)
    this.patch({ failedUploads: 0 })
    if (retrying.length === 0) return

    const stillFailed: PendingAudioUpload[] = []
    let lastError: unknown = null
    for (const task of retrying) {
      try {
        await this.uploadOne(task)
      } catch (error) {
        stillFailed.push(task)
        lastError = error
      }
    }

    this.failedUploads.push(...stillFailed)
    this.patch({ failedUploads: this.failedUploads.length })
    if (stillFailed.length > 0) {
      throw lastError instanceof Error ? lastError : new Error('Could not upload meeting audio.')
    }
  }

  // ── stopping ───────────────────────────────────────────────────────────────

  /**
   * Flush the final chunk, drain the queue, and release the microphone.
   *
   * Returns what was captured so the caller can decide whether to finalize the
   * server session or cancel it. Throws only if audio could not be saved, in
   * which case the session enters `needs_retry` with the blobs still in memory.
   */
  async stop(): Promise<StopSummary> {
    if (!this.isActive) {
      return { capturedAudioBytes: 0, uploadedChunks: 0, failedUploads: 0 }
    }

    this.patch({ phase: 'stopping' })
    this.cancelCycle?.()
    this.cancelCycle = null

    const recorder = this.recorder
    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        this.isStopping = true
        // Chain after the existing handler so the final chunk is flushed and
        // enqueued before the recorder counts as stopped.
        const existing = recorder.onstop
        recorder.onstop = (event) => {
          if (existing) {
            try { (existing as (ev: Event) => void)(event as Event) } catch { /* continue */ }
          }
          resolve()
        }
        recorder.stop()
      })
    }

    this.teardownMedia()

    try {
      await this.uploadChain
      await this.retryFailedUploads()
    } catch (error) {
      // The audio is still held. The caller surfaces a retry affordance rather
      // than losing the recording.
      this.patch({ phase: 'needs_retry' })
      throw error
    }

    const summary: StopSummary = {
      capturedAudioBytes: this.snapshot.capturedAudioBytes,
      uploadedChunks: this.snapshot.uploadedChunks,
      failedUploads: this.failedUploads.length,
    }
    this.isStopping = false
    return summary
  }

  /**
   * The audio is uploaded but the server did not accept the finalize request.
   *
   * Without this the session sat in `stopping` — a pulsing "Recording" pill
   * and a Stop button that read as if nothing had happened — instead of
   * offering Retry save (MTG-022). Calling `stop()` again from `needs_retry`
   * re-drains any failed chunk and returns the summary, so the caller can
   * simply repeat its finalize.
   */
  markSaveFailed(): void {
    if (this.snapshot.phase === 'stopping') this.patch({ phase: 'needs_retry' })
  }

  /** Called once the caller has settled the session with the server. */
  reset(): void {
    this.teardownMedia()
    this.uploadChain = Promise.resolve()
    this.failedUploads = []
    this.isStopping = false
    this.patch({ ...IDLE_SNAPSHOT })
  }

  /**
   * Release hardware without finalizing anything.
   *
   * For document unload, where there is no time to drain a queue and no point
   * trying — in-memory blobs die with the page either way.
   */
  dispose(): void {
    this.teardownMedia()
  }

  private teardownMedia(): void {
    this.cancelCycle?.()
    this.cancelElapsed?.()
    this.cancelSilenceSampler?.()
    this.cancelLevelSampler?.()
    this.cancelCycle = null
    this.cancelElapsed = null
    this.cancelSilenceSampler = null
    this.cancelLevelSampler = null

    try { this.stream?.getTracks().forEach((track) => track.stop()) } catch { /* already gone */ }
    try { this.graph?.dispose() } catch { /* already gone */ }

    this.recorder = null
    this.stream = null
    this.graph = null
    this.analyser = null
    this.patch({ micLevel: 0 })
  }
}

/**
 * How long to wait before retrying, or null when the error is not a held lease.
 *
 * The uploader signals a held claim by throwing an error carrying
 * `retryAfterSeconds`; anything else is terminal for this attempt.
 */
function leaseRetryDelay(error: unknown, attempt: number): number | null {
  const held = (error as { claimHeld?: boolean } | null)?.claimHeld
  if (!held) return null
  const seconds = (error as { retryAfterSeconds?: number | null }).retryAfterSeconds ?? null
  return retryDelayMs(seconds, attempt)
}
