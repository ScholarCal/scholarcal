export const COMPANION_POLL_MS = 45_000
const MAX_BACKOFF_MS = 10 * 60_000

export type CompanionPollResult =
  | { kind: 'ok'; userId: unknown }
  | { kind: 'http'; status: number }
  | { kind: 'network' }

export type CompanionPollDecision = {
  /** undefined keeps the current state: a transient failure never disables. */
  enabled: boolean | undefined
  failures: number
  delayMs: number
  status: string
}

/**
 * CMP-001: only a definitive answer (signed out, free plan, another account)
 * turns the companion off. Network errors and server errors back off and keep
 * the current state, so one failed poll cannot hide the tray mid-recording.
 */
export function decideCompanionPoll(result: CompanionPollResult, userId: string, failures: number): CompanionPollDecision {
  if (result.kind === 'ok') {
    const allowed = result.userId === userId
    return {
      enabled: allowed, failures: 0, delayMs: COMPANION_POLL_MS,
      status: allowed ? 'Connected. Right-click your robot or tray icon to record a meeting.' : 'Could not connect. Retrying…',
    }
  }
  if (result.kind === 'http' && (result.status === 401 || result.status === 403)) {
    return {
      enabled: false, failures: 0, delayMs: COMPANION_POLL_MS,
      status: result.status === 403 ? 'The companion is included with ScholarCal’s paid plans.' : 'Could not connect. Retrying…',
    }
  }
  const next = failures + 1
  return {
    enabled: undefined, failures: next,
    delayMs: Math.min(MAX_BACKOFF_MS, COMPANION_POLL_MS * 2 ** Math.min(next, 6)),
    status: 'Connection lost. Retrying…',
  }
}
