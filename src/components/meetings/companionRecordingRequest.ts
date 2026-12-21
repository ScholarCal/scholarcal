import { useEffect, useRef } from 'react'

/** A pending agent recording request, as handed to the companion by /api/companion. */
export type CompanionRecordingRequest = { id: string; title: string; requester: string; expiresAt: string }

type Bridge = {
  requestRecording?: (request: CompanionRecordingRequest) => void
  onAction(fn: (action: string, text?: string) => void): () => void
}

export type RecordingRequestDecision = 'started' | 'declined' | 'failed'

/** Ask the desktop app's consent dialog once per request, and only when idle. */
export function shouldAskAboutRecordingRequest(
  request: CompanionRecordingRequest | null | undefined,
  state: { enabled: boolean; isRecording: boolean; working: boolean; asked: ReadonlySet<string>; canAsk: boolean; now: number },
): request is CompanionRecordingRequest {
  return Boolean(request?.id) && state.enabled && state.canAsk && !state.isRecording && !state.working
    && !state.asked.has(request!.id) && Date.parse(request!.expiresAt) > state.now
}

/**
 * CMP-REC-003: the owner's answer in the consent dialog. Recording starts only
 * on `record-request-accepted`, which the desktop app sends after the owner
 * clicks Start before the request expired, and it is saved under the title
 * the owner saw. Returns false for actions this module does not own.
 */
export async function handleRecordingRequestAction(
  action: string,
  id: string | undefined,
  deps: {
    lookup: (id: string) => CompanionRecordingRequest | undefined
    start: (input: { title: string }) => Promise<unknown>
    report: (id: string, decision: RecordingRequestDecision) => Promise<void>
    forget: (id: string) => void
    now: () => number
  },
): Promise<boolean> {
  if (!id) return false
  if (action === 'record-request-unavailable') {
    // The desktop app could not show the dialog (tray not ready, busy):
    // ask again on the next poll if the request is still pending.
    deps.forget(id)
    return true
  }
  if (action !== 'record-request-accepted' && action !== 'record-request-declined') return false
  if (action === 'record-request-declined') {
    await deps.report(id, 'declined')
    return true
  }
  const request = deps.lookup(id)
  // Never record for a request this page did not present, or after it expired.
  if (!request || Date.parse(request.expiresAt) <= deps.now()) return true
  let started = false
  // startRecording resolves to the new meeting id, or null when it could not start.
  try { started = Boolean(await deps.start({ title: request.title })) } catch { started = false }
  await deps.report(id, started ? 'started' : 'failed')
  return true
}

async function reportDecision(id: string, decision: RecordingRequestDecision) {
  try {
    await fetch('/api/companion/recording-requests/' + encodeURIComponent(id), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }),
    })
  } catch { /* The request expires on its own; the agent then sees "expired". */ }
}

/**
 * Call this AFTER the effect that reports the tray state to the desktop app:
 * effects run in order, so the app has its tray before the request arrives.
 */
export function useCompanionRecordingRequest(input: {
  bridge: Bridge | undefined
  request: CompanionRecordingRequest | null | undefined
  enabled: boolean
  isRecording: boolean
  working: boolean
  startRecording: (input: { title: string }) => Promise<unknown>
}) {
  const { bridge, request, enabled, isRecording, working, startRecording } = input
  const asked = useRef(new Map<string, CompanionRecordingRequest>())
  useEffect(() => {
    const seen = new Set(asked.current.keys())
    if (!shouldAskAboutRecordingRequest(request, {
      enabled, isRecording, working, asked: seen, canAsk: typeof bridge?.requestRecording === 'function', now: Date.now(),
    })) return
    asked.current.set(request.id, request)
    bridge!.requestRecording!({ id: request.id, title: request.title, requester: request.requester, expiresAt: request.expiresAt })
  }, [bridge, request, enabled, isRecording, working])

  useEffect(() => {
    if (!bridge) return
    return bridge.onAction((action, id) => {
      void handleRecordingRequestAction(action, id, {
        lookup: (key) => asked.current.get(key),
        start: startRecording,
        report: reportDecision,
        forget: (key) => { asked.current.delete(key) },
        now: () => Date.now(),
      })
    })
  }, [bridge, startRecording])
}
