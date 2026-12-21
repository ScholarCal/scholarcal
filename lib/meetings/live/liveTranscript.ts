/**
 * The live half of meeting transcription.
 *
 * Audio streams to ElevenLabs Scribe v2 Realtime over a WebSocket and comes
 * back as partial text almost immediately, then as committed segments when a
 * phrase closes. This exists because the durable path cannot be fast: it
 * records in 60-second chunks, uploads each one and batch-transcribes it, so
 * nothing can appear in under a minute however good the model is.
 *
 * This is deliberately a *view*, not a system of record. The segment uploads in
 * `lib/meetings.ts` are unchanged and remain authoritative. If the socket never
 * opens, drops mid-meeting, or the vendor errors, the meeting still transcribes
 * in full from those segments and the user loses only the live text. That is
 * what makes it safe to put in front of testers.
 */

import { pcmToBase64 } from './pcm'

/** What the caller renders. Partial text is replaced as it firms up. */
export type LiveTranscriptState = {
  /** Phrases the transcriber has finalised, in order. */
  committed: string[]
  /** The phrase currently being spoken, which will change. */
  partial: string
}

export type LiveTranscriptSession = {
  /** Feeds one frame of 16 kHz PCM. Silently ignored once closed. */
  send: (pcm: Int16Array) => void
  close: () => void
}

const SOCKET_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime'
const MODEL_ID = 'scribe_v2_realtime'

type ScribeMessage = {
  message_type?: string
  type?: string
  text?: string
  transcript?: string
}

/** Scribe names its events in SCREAMING_SNAKE; be lenient about the exact shape. */
export function readMessage(raw: string): { kind: 'partial' | 'committed'; text: string } | null {
  let parsed: ScribeMessage
  try {
    parsed = JSON.parse(raw) as ScribeMessage
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const rawText = parsed.text ?? parsed.transcript
  if (typeof rawText !== 'string') return null
  const text = rawText.trim()
  if (!text) return null
  const type = String(parsed.message_type ?? parsed.type ?? '').toUpperCase()
  if (type.includes('PARTIAL')) return { kind: 'partial', text }
  if (type.includes('COMMITTED') || type.includes('FINAL')) return { kind: 'committed', text }
  return null
}

/**
 * Opens a live transcription session.
 *
 * Returns null when live transcription is unavailable for any reason — no
 * token, no socket, a vendor error. The caller carries on recording.
 */
export async function startLiveTranscript(input: {
  /** Fetches a single-use token from our own server; the API key never ships. */
  requestToken: () => Promise<string | null>
  onState: (state: LiveTranscriptState) => void
  onUnavailable?: (reason: string) => void
}): Promise<LiveTranscriptSession | null> {
  if (typeof WebSocket === 'undefined') {
    input.onUnavailable?.('This device cannot stream live transcription.')
    return null
  }

  const token = await input.requestToken().catch(() => null)
  if (!token) {
    input.onUnavailable?.('Live transcription is unavailable; the recording is still being saved.')
    return null
  }

  let socket: WebSocket
  try {
    socket = new WebSocket(`${SOCKET_URL}?model_id=${MODEL_ID}&audio_format=pcm_16000&commit_strategy=vad&token=${encodeURIComponent(token)}`)
  } catch {
    input.onUnavailable?.('Could not reach live transcription.')
    return null
  }

  const state: LiveTranscriptState = { committed: [], partial: '' }
  let open = false
  let closed = false
  // Frames captured before the socket finishes opening are held rather than
  // dropped, so the first words of a meeting are not lost to the handshake.
  const pending: string[] = []
  const MAX_PENDING = 40

  socket.onopen = () => {
    open = true
    for (const frame of pending.splice(0)) {
      try { socket.send(frame) } catch { /* closed underneath us */ }
    }
  }

  socket.onmessage = (event) => {
    if (closed || typeof event.data !== 'string') return
    const message = readMessage(event.data)
    if (!message) return
    if (message.kind === 'partial') {
      state.partial = message.text
    } else {
      state.committed = [...state.committed, message.text]
      state.partial = ''
    }
    input.onState({ ...state })
  }

  socket.onclose = socket.onerror = () => {
    // Never surfaced as a recording error: the segments are still uploading.
    if (closed) return
    closed = true
    pending.length = 0
    input.onUnavailable?.('Live captions disconnected. Your recording is still being saved.')
  }

  return {
    send: (pcm: Int16Array) => {
      if (closed || pcm.length === 0) return
      const frame = JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: pcmToBase64(pcm), sample_rate: 16000, commit: false })
      if (!open) {
        // A long stall must not grow without bound; older audio is the audio
        // least worth keeping once the socket is clearly not coming up.
        if (pending.length >= MAX_PENDING) pending.shift()
        pending.push(frame)
        return
      }
      try { socket.send(frame) } catch { /* the close handler reports it */ }
    },
    close: () => {
      closed = true
      pending.length = 0
      try { socket.close() } catch { /* already gone */ }
    },
  }
}
