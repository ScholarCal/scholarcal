/**
 * Settling meeting sessions that nothing is going to finish.
 *
 * A session advances through `recording` → `processing` → a terminal state, and
 * every one of those transitions is written by a process that can die: the
 * browser tab that is recording, the route that stops it, the job that
 * transcribes. When one does, the row keeps whichever status it was last given
 * and nothing ever revisits it. Production held 33 such rows, the oldest from
 * March, and each one is a meeting the UI still shows as in-flight with a
 * spinner that will never resolve.
 *
 * The specific inconsistency worth naming: a session whose `transcript_status`
 * has reached a terminal value while `status` is still `processing`. The stop
 * route writes both, so this shape only occurs when it died between the two
 * writes — the work finished and the row never learned.
 *
 * Deciding is separated from writing on purpose. What a stale row should settle
 * to is a judgement about the user's data, and it is worth being able to state
 * it, test it, and read it back without a database.
 */

export type MeetingSessionState = {
  id: string
  status: string
  transcript_status: string | null
  summary_status: string | null
  recommendations_status: string | null
  /** Last write of any kind. Falls back to `created_at` when absent. */
  updated_at?: string | null
  created_at?: string | null
  stopped_at?: string | null
  /** Transcript rows actually written for this session. */
  segment_count: number
}

export type MeetingSessionSettlement = {
  status: 'completed' | 'failed'
  transcript_status: 'ready' | 'failed' | 'empty'
  summary_status: string
  recommendations_status: string
  /** Why this row was settled, for the audit trail and for the operator. */
  reason:
    | 'transcript_settled_but_status_did_not'
    | 'transcript_captured_but_never_finalised'
    | 'abandoned_with_nothing_captured'
}

/** Nothing waits on these, so nothing needs settling. */
const TERMINAL_SESSION_STATUSES = new Set(['completed', 'failed', 'canceled', 'cancelled'])

/** Transcript outcomes that represent a finished answer, good or bad. */
const TERMINAL_TRANSCRIPT_STATUSES = new Set(['ready', 'failed', 'empty'])

/**
 * How long a session may sit untouched before it counts as abandoned.
 *
 * Six hours rather than minutes: a long recording legitimately holds `recording`
 * for hours, and settling one that is still running would destroy live work.
 * Every row found in production was months or weeks old, so there is no need to
 * be aggressive to catch them.
 */
export const DEFAULT_STALE_AFTER_MS = 6 * 60 * 60 * 1000

function lastTouchedMs(session: MeetingSessionState): number | null {
  for (const value of [session.updated_at, session.created_at]) {
    if (!value) continue
    const parsed = Date.parse(value)
    if (!Number.isNaN(parsed)) return parsed
  }
  return null
}

/**
 * Summary and recommendations follow the transcript.
 *
 * A dependent stage that never ran must not stay `pending`, because `pending` is
 * exactly what makes the UI spin. It settles to the same shape as the transcript
 * — `empty` when there was nothing to work from, `failed` when there was and it
 * never happened — so a retry is offered only where a retry could help.
 */
function settleDependent(current: string | null, transcript: 'ready' | 'failed' | 'empty'): string {
  if (current && TERMINAL_TRANSCRIPT_STATUSES.has(current)) return current
  return transcript === 'empty' ? 'empty' : 'failed'
}

/**
 * What a stale session should settle to, or null to leave it alone.
 *
 * Returns null for anything already terminal, anything still recent enough to
 * plausibly be running, and anything awaiting a person.
 */
export function settleStaleSession(
  session: MeetingSessionState,
  now: Date = new Date(),
  options: { staleAfterMs?: number } = {},
): MeetingSessionSettlement | null {
  if (TERMINAL_SESSION_STATUSES.has(session.status)) return null

  const touched = lastTouchedMs(session)
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS
  // No usable timestamp: leave it. Guessing at the age of a row is a worse
  // failure than letting an operator look at it.
  if (touched === null) return null
  if (now.getTime() - touched < staleAfterMs) return null

  const transcript = session.transcript_status ?? 'pending'

  // The transcript reached an answer and the session never caught up. Keep the
  // answer — it is the one piece of real information here — and derive the
  // session status from it.
  if (TERMINAL_TRANSCRIPT_STATUSES.has(transcript)) {
    const settled = transcript as 'ready' | 'failed' | 'empty'
    return {
      status: settled === 'failed' ? 'failed' : 'completed',
      transcript_status: settled,
      summary_status: settleDependent(session.summary_status, settled),
      recommendations_status: settleDependent(session.recommendations_status, settled),
      reason: 'transcript_settled_but_status_did_not',
    }
  }

  // Speech was captured and written; only the finalising step never ran. The
  // transcript is real and the user should be able to read it.
  if (session.segment_count > 0) {
    return {
      status: 'completed',
      transcript_status: 'ready',
      summary_status: settleDependent(session.summary_status, 'ready'),
      recommendations_status: settleDependent(session.recommendations_status, 'ready'),
      reason: 'transcript_captured_but_never_finalised',
    }
  }

  // Nothing was captured and nothing is coming. Not `empty`: `empty` means the
  // pipeline ran and found no speech, which is a different thing from a
  // recording that was abandoned before it produced anything.
  return {
    status: 'failed',
    transcript_status: 'failed',
    summary_status: settleDependent(session.summary_status, 'failed'),
    recommendations_status: settleDependent(session.recommendations_status, 'failed'),
    reason: 'abandoned_with_nothing_captured',
  }
}
