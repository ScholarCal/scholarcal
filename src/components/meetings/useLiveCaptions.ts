'use client'

import { useEffect, useRef, useState } from 'react'
import type { RecordingSession, RecordingSnapshot } from '@/lib/meetings/recordingSession'
import { startLiveTranscript, type LiveTranscriptSession, type LiveTranscriptState } from '@/lib/meetings/live/liveTranscript'
import { startPcmTap, type PcmTap } from '@/lib/meetings/live/pcmTap'
import { requestCaptionToken } from '@/lib/meetings/live/captionAccess'
import { CaptionLedger } from '@/lib/meetings/live/captionLedger'

const empty: LiveTranscriptState = { committed: [], partial: '' }

export function useLiveCaptions(session: RecordingSession | null, snapshot: RecordingSnapshot) {
  const [text, setText] = useState(empty)
  const [notice, setNotice] = useState('')
  const history = useRef<string[]>([])
  // Set when the server says the plan has no realtime captions (MTG-012). The
  // socket is then never opened for this meeting and no notice is shown: free
  // accounts see the chunked transcript exactly as before.
  const upgradeRequired = useRef(false)
  // Timed record of committed phrases, sent with each audio chunk so the server
  // can reuse the captions as the transcript (PERF-014).
  const ledger = useRef(new CaptionLedger())

  useEffect(() => {
    ledger.current.reset()
    history.current = []
    upgradeRequired.current = false
    setText(empty)
    setNotice('')
  }, [snapshot.meetingId])

  useEffect(() => {
    const stream = session?.captionStream
    if (!session || !stream || snapshot.phase !== 'recording' || upgradeRequired.current) return
    const controller = new AbortController()
    const signal = controller.signal
    let tap: PcmTap | null = null
    let socket: LiveTranscriptSession | null = null
    let retry: ReturnType<typeof setTimeout>
    const pending: Int16Array[] = []

    async function connect(firstToken?: string) {
      // Committed phrases survive a reconnect or a pause/resume cycle.
      const previous = history.current
      let preloaded = firstToken
      const next = await startLiveTranscript({
        requestToken: async () => {
          if (preloaded) { const token = preloaded; preloaded = undefined; return token }
          const result = await requestCaptionToken(fetch, signal)
          if (result.kind === 'upgrade_required') upgradeRequired.current = true
          return result.kind === 'token' && !signal.aborted ? result.token : null
        },
        onState: state => {
          if (signal.aborted || !session?.captionStream) return
          ledger.current.observe(state)
          history.current = [...previous, ...state.committed]
          setNotice('')
          setText({ committed: history.current, partial: state.partial })
        },
        onUnavailable: reason => {
          ledger.current.socketClosed()
          if (signal.aborted || upgradeRequired.current) return
          setNotice(reason)
          clearTimeout(retry)
          retry = setTimeout(() => { socket?.close(); socket = null; void connect() }, 30_000)
        },
      })
      if (signal.aborted) { next?.close(); return }
      socket = next
      if (socket) for (const frame of pending.splice(0)) socket.send(frame)
    }

    void (async () => {
      // Ask for the token before touching the audio: a free plan never gets a
      // PCM tap or a socket.
      const first = await requestCaptionToken(fetch, signal)
      if (signal.aborted) return
      if (first.kind === 'upgrade_required') { upgradeRequired.current = true; return }
      const next = await startPcmTap(stream, pcm => {
        if (session.captionStream !== stream || signal.aborted) return
        if (socket) socket.send(pcm)
        else {
          if (pending.length >= 32) pending.shift()
          pending.push(pcm)
        }
      })
      if (signal.aborted) { await next?.stop(); return }
      tap = next
      if (tap) await connect(first.kind === 'token' ? first.token : undefined)
      else setNotice('Live captions unavailable. Your recording is still being saved.')
    })()
    return () => { controller.abort(); clearTimeout(retry); socket?.close(); ledger.current.socketClosed(); void tap?.stop() }
  }, [session, snapshot.meetingId, snapshot.phase])
  return { ...text, notice, ledger: ledger.current }
}
