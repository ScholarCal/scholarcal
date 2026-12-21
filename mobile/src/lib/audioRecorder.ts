/**
 * Microphone capture for voice dictation and meeting recording. WKWebView has
 * no SpeechRecognition API, so both features record with MediaRecorder and let
 * the server transcribe. iOS produces audio/mp4; desktop browsers audio/webm.
 */

export type ActiveRecorder = {
  mimeType: string
  /** Stops the recorder, releases the microphone, and resolves the captured audio. */
  stop: () => Promise<Blob | null>
}

export function recorderSupported(): boolean {
  return typeof window !== 'undefined'
    && window.isSecureContext
    && !!navigator.mediaDevices?.getUserMedia
    && typeof window.MediaRecorder !== 'undefined'
}

function pickMimeType(): string {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return candidates.find((candidate) => window.MediaRecorder.isTypeSupported(candidate)) ?? ''
}

export function audioFileExtension(mimeType: string): string {
  if (mimeType.includes('ogg')) return 'ogg'
  if (mimeType.includes('mp4') || mimeType.includes('mpeg')) return 'm4a'
  return 'webm'
}

export async function startAudioRecorder(): Promise<ActiveRecorder> {
  if (!recorderSupported()) throw new Error('This device cannot record audio here.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const mimeType = pickMimeType()
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
  const chunks: Blob[] = []
  recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data) }
  recorder.start(1000)

  return {
    mimeType: recorder.mimeType || mimeType || 'audio/mp4',
    stop: () => new Promise((resolve) => {
      const finish = () => {
        stream.getTracks().forEach((track) => track.stop())
        resolve(chunks.length ? new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/mp4' }) : null)
      }
      if (recorder.state === 'inactive') { finish(); return }
      recorder.onstop = finish
      try { recorder.stop() } catch { finish() }
    }),
  }
}

export type ChunkedRecorder = {
  mimeType: string
  /**
   * The captured microphone stream, so live transcription can tap the same
   * audio rather than opening a second microphone — two `getUserMedia` calls
   * would contend for the device and risk the two paths hearing different
   * things. After an interruption this is the reopened stream.
   */
  readonly stream: MediaStream
  /** Stops recording, releases the microphone, and resolves the final (possibly partial) segment. */
  stop: () => Promise<Blob | null>
}

/** Upper bound on waiting for a recorder's final data after Stop. */
const STOP_FLUSH_TIMEOUT_MS = 4_000

export type CaptureInterruptionHandlers = {
  /** iOS took the microphone (app backgrounded, screen locked, a call). */
  onInterrupted?: () => void
  /** Capture is running again; anything said in between was not recorded. */
  onResumed?: () => void
  /** The microphone was reopened on a new stream; anything tapping the old one must move. */
  onStreamReplaced?: (stream: MediaStream) => void
}

/** The browser surface the chunked recorder needs, injectable for tests. */
export type ChunkedRecorderDeps = {
  getUserMedia: () => Promise<MediaStream>
  createRecorder: (stream: MediaStream, mimeType: string) => MediaRecorder
  pickMimeType: () => string
  /** Where visibility changes are observed; absent outside a browser. */
  visibility?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
  setInterval: (callback: () => void, ms: number) => unknown
  clearInterval: (handle: unknown) => void
}

function browserChunkedRecorderDeps(): ChunkedRecorderDeps {
  return {
    getUserMedia: () => navigator.mediaDevices.getUserMedia({ audio: true }),
    createRecorder: (stream, mimeType) => new MediaRecorder(stream, mimeType ? { mimeType } : undefined),
    pickMimeType,
    visibility: typeof document === 'undefined' ? undefined : document,
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (handle) => window.clearInterval(handle as number),
  }
}

/**
 * Records in fixed-length cycles, handing each completed segment to
 * onSegment as soon as it's flushed, instead of buffering an entire
 * recording in memory for a single upload at the end (which silently drops
 * the whole meeting once it exceeds the server's per-upload size limit).
 *
 * Segments are produced via stop/restart rather than MediaRecorder's
 * `timeslice` option: with `timeslice`, every fragment after the first lacks
 * a valid container header, which the transcription API rejects. This
 * mirrors the web meetings recorder's cycling technique.
 */
export async function startChunkedAudioRecorder(
  onSegment: (blob: Blob) => void,
  segmentIntervalMs = 60_000,
  handlers: CaptureInterruptionHandlers = {},
): Promise<ChunkedRecorder> {
  if (!recorderSupported()) throw new Error('This device cannot record audio here.')
  return createChunkedRecorder(browserChunkedRecorderDeps(), onSegment, segmentIntervalMs, handlers)
}

/**
 * The cycling recorder itself (MTG-024).
 *
 * Two failures it exists to prevent. WKWebView ends or mutes the microphone
 * when the app is backgrounded or the phone locks; the old recorder then
 * stopped for good while the timer kept counting, so everything after the
 * first lock was silently missing. Now an ended track is reopened as soon as
 * the app is visible again, and both edges are reported so the UI can say so.
 * And Stop pressed while a minute rotation was still flushing used to resolve
 * before that flush arrived, dropping the tail of the meeting.
 */
export async function createChunkedRecorder(
  deps: ChunkedRecorderDeps,
  onSegment: (blob: Blob) => void,
  segmentIntervalMs: number,
  handlers: CaptureInterruptionHandlers = {},
): Promise<ChunkedRecorder> {
  let stream = await deps.getUserMedia()
  const mimeType = deps.pickMimeType()
  let recorder = deps.createRecorder(stream, mimeType)
  const resolvedMimeType = recorder.mimeType || mimeType || 'audio/mp4'
  let stopping = false
  let finishStop: (() => void) | null = null
  let interrupted = false
  let reopening: Promise<void> | null = null
  /** Each recorder buffers its own data: two containers must never be mixed into one Blob. */
  const buffers = new Map<MediaRecorder, Blob[]>()
  /** Recorders started or stopped whose `stop` event has not arrived yet. */
  const unsettled = new Set<MediaRecorder>()
  let finalBlob: Blob | null = null

  const takeBlob = (target: MediaRecorder): Blob | null => {
    const chunks = buffers.get(target) ?? []
    if (chunks.length === 0) return null
    const blob = new Blob(chunks.splice(0), { type: resolvedMimeType })
    return blob.size > 0 ? blob : null
  }

  const startRecorder = (target: MediaRecorder): boolean => {
    try {
      target.start()
      unsettled.add(target)
      return true
    } catch {
      return false
    }
  }

  const markInterrupted = () => {
    if (interrupted || stopping) return
    interrupted = true
    try { handlers.onInterrupted?.() } catch { /* reporting is not load-bearing */ }
  }

  const markResumed = () => {
    if (!interrupted || stopping) return
    interrupted = false
    try { handlers.onResumed?.() } catch { /* reporting is not load-bearing */ }
  }

  const wire = (target: MediaRecorder, source: MediaStream) => {
    buffers.set(target, [])
    target.ondataavailable = (event) => { if (event.data.size > 0) buffers.get(target)?.push(event.data) }
    target.onstop = () => {
      unsettled.delete(target)
      const blob = takeBlob(target)
      if (target !== recorder) {
        // A recorder replaced after an interruption, whose stop arrived late.
        // Its audio is a segment of its own; uploading it before Stop resolves
        // keeps it ahead of the final segment.
        if (blob) onSegment(blob)
        if (stopping && unsettled.size === 0) finishStop?.()
        return
      }
      if (stopping) {
        finalBlob = blob
        if (unsettled.size === 0) finishStop?.()
        return
      }
      if (blob) onSegment(blob)
      if (source.active && !startRecorder(target)) markInterrupted()
    }
    for (const track of source.getAudioTracks()) {
      track.addEventListener?.('mute', markInterrupted)
      track.addEventListener?.('unmute', markResumed)
      track.addEventListener?.('ended', () => {
        if (stopping || source !== stream) return
        markInterrupted()
        void reopen()
      })
    }
  }

  /** Reopen the microphone once the app can actually hold it again. */
  const reopen = (): Promise<void> => {
    if (reopening || stopping) return reopening ?? Promise.resolve()
    reopening = (async () => {
      try {
        if (deps.visibility && deps.visibility.visibilityState !== 'visible') {
          await new Promise<void>((resolve) => {
            const onVisible = () => {
              if (deps.visibility!.visibilityState !== 'visible') return
              deps.visibility!.removeEventListener('visibilitychange', onVisible)
              resolve()
            }
            deps.visibility!.addEventListener('visibilitychange', onVisible)
          })
        }
        if (stopping) return
        const next = await deps.getUserMedia()
        if (stopping) {
          next.getTracks().forEach((track) => track.stop())
          return
        }
        stream.getTracks().forEach((track) => track.stop())
        stream = next
        recorder = deps.createRecorder(next, mimeType)
        wire(recorder, next)
        if (!startRecorder(recorder)) throw new Error('Could not restart the recorder.')
        try { handlers.onStreamReplaced?.(next) } catch { /* live captions are optional */ }
        markResumed()
      } catch {
        // Permission revoked or the device is busy (a call). Stay interrupted;
        // the next visibility change tries again.
        if (deps.visibility && !stopping) {
          const retry = () => {
            if (deps.visibility!.visibilityState !== 'visible') return
            deps.visibility!.removeEventListener('visibilitychange', retry)
            void reopen()
          }
          deps.visibility.addEventListener('visibilitychange', retry)
        }
      } finally {
        reopening = null
      }
    })()
    return reopening
  }

  wire(recorder, stream)
  if (!startRecorder(recorder)) {
    stream.getTracks().forEach((track) => track.stop())
    throw new Error('Could not start recording.')
  }

  const cycleInterval = deps.setInterval(() => {
    if (!stopping && recorder.state === 'recording') recorder.stop()
  }, segmentIntervalMs)

  return {
    mimeType: resolvedMimeType,
    get stream() { return stream },
    stop: () => new Promise((resolve) => {
      stopping = true
      deps.clearInterval(cycleInterval)
      let settled = false
      let safety: ReturnType<typeof setTimeout> | undefined
      const finish = () => {
        if (settled) return
        settled = true
        finishStop = null
        if (safety !== undefined) clearTimeout(safety)
        stream.getTracks().forEach((track) => track.stop())
        // Handed over exactly once: a Retry save calls stop() again and must
        // not re-upload the final segment under a new index.
        const blob = finalBlob ?? takeBlob(recorder)
        finalBlob = null
        resolve(blob)
      }
      finishStop = finish
      if (recorder.state !== 'inactive') {
        try { recorder.stop() } catch { unsettled.delete(recorder) }
      }
      // Wait for every outstanding stop event — a rotation still flushing, or
      // a replaced recorder whose stop arrived late — so no audio is dropped.
      if (unsettled.size === 0) {
        finish()
        return
      }
      // WebKit has always delivered these; never let Stop hang if it doesn't.
      safety = setTimeout(finish, STOP_FLUSH_TIMEOUT_MS)
    }),
  }
}
