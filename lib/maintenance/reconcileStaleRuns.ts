/**
 * The sweep that applies the stale-run decisions.
 *
 * Kept apart from the deciders in `lib/meetings/staleSessions.ts` and
 * `lib/workflows/staleWorkflows.ts`: those say what a row should become, this
 * one talks to the database. The split is what lets the judgement be tested
 * without a database and the writing be tested without re-litigating the
 * judgement.
 *
 * Every write is conditioned on the status the row still had when it was read.
 * A sweep runs on a schedule and a user can be doing something at the same
 * moment, so a session that stops between the read and the write must win —
 * settling it afterwards would overwrite a real result with "abandoned".
 */

import {
  settleStaleSession,
  type MeetingSessionSettlement,
  type MeetingSessionState,
} from '@/lib/meetings/staleSessions'
import {
  isUnfinishedStep,
  settleStaleWorkflow,
  SETTLED_STEP_STATUS,
  type WorkflowSettlement,
  type WorkflowState,
} from '@/lib/workflows/staleWorkflows'

type Db = {
  from: (table: string) => any
}

export type ReconcileOptions = {
  now?: Date
  /** Report what would change without writing anything. */
  dryRun?: boolean
  /** Cap on rows examined per table, so one sweep cannot run unbounded. */
  limit?: number
  sessionStaleAfterMs?: number
  workflowStaleAfterMs?: number
}

export type SettledSession = { id: string } & MeetingSessionSettlement
export type SettledWorkflow = { id: string } & WorkflowSettlement

export type ReconcileReport = {
  now: string
  dryRun: boolean
  sessions: { scanned: number; settled: SettledSession[]; errors: string[] }
  workflows: { scanned: number; settled: SettledWorkflow[]; errors: string[] }
}

/** Statuses that can still be waiting on a process that may have died. */
const UNSETTLED_SESSION_STATUSES = ['scheduled', 'recording', 'processing']
const UNSETTLED_WORKFLOW_STATUSES = ['planning', 'running']

const DEFAULT_LIMIT = 500

export async function reconcileStaleMeetingSessions(
  db: Db,
  options: ReconcileOptions = {},
): Promise<ReconcileReport['sessions']> {
  const now = options.now ?? new Date()
  const errors: string[] = []

  const { data, error } = await db
    .from('meeting_sessions')
    .select('id, status, transcript_status, summary_status, recommendations_status, created_at, updated_at, stopped_at')
    .in('status', UNSETTLED_SESSION_STATUSES)
    .order('created_at', { ascending: true })
    .limit(options.limit ?? DEFAULT_LIMIT)

  if (error) return { scanned: 0, settled: [], errors: [error.message ?? String(error)] }

  const rows = (data ?? []) as Array<Omit<MeetingSessionState, 'segment_count'>>
  const segmentCounts = await countTranscriptSegments(db, rows.map((row) => row.id))

  const settled: SettledSession[] = []
  for (const row of rows) {
    const settlement = settleStaleSession(
      { ...row, segment_count: segmentCounts.get(row.id) ?? 0 },
      now,
      { ...(options.sessionStaleAfterMs ? { staleAfterMs: options.sessionStaleAfterMs } : {}) },
    )
    if (!settlement) continue

    if (!options.dryRun) {
      const { error: writeError } = await db
        .from('meeting_sessions')
        .update({
          status: settlement.status,
          transcript_status: settlement.transcript_status,
          summary_status: settlement.summary_status,
          recommendations_status: settlement.recommendations_status,
          // A settled session has stopped, whether or not anything recorded the
          // moment it did.
          stopped_at: row.stopped_at ?? now.toISOString(),
        })
        .eq('id', row.id)
        // Only if it is still the row we judged.
        .eq('status', row.status)

      if (writeError) {
        errors.push(`${row.id}: ${writeError.message ?? String(writeError)}`)
        continue
      }
    }

    settled.push({ id: row.id, ...settlement })
  }

  return { scanned: rows.length, settled, errors }
}

/**
 * Segment counts for the sessions under consideration.
 *
 * Read as one pass over the ids rather than a count per session: the sweep is
 * bounded but a per-row round trip on a few hundred sessions is needless.
 */
async function countTranscriptSegments(db: Db, meetingIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (meetingIds.length === 0) return counts

  const { data, error } = await db
    .from('meeting_transcript_segments')
    .select('meeting_id')
    .in('meeting_id', meetingIds)

  // A failed count must not be read as "no speech was captured" — that would
  // settle a session with a real transcript to failed. Treating it as unknown
  // leaves those rows for the next sweep.
  if (error) {
    for (const id of meetingIds) counts.set(id, 1)
    return counts
  }

  for (const row of (data ?? []) as Array<{ meeting_id: string }>) {
    counts.set(row.meeting_id, (counts.get(row.meeting_id) ?? 0) + 1)
  }
  return counts
}

export async function reconcileStaleWorkflows(
  db: Db,
  options: ReconcileOptions = {},
): Promise<ReconcileReport['workflows']> {
  const now = options.now ?? new Date()
  const errors: string[] = []

  const { data, error } = await db
    .from('workflows')
    .select('id, status, created_at, updated_at')
    .in('status', UNSETTLED_WORKFLOW_STATUSES)
    .order('created_at', { ascending: true })
    .limit(options.limit ?? DEFAULT_LIMIT)

  if (error) return { scanned: 0, settled: [], errors: [error.message ?? String(error)] }

  const rows = (data ?? []) as WorkflowState[]
  const settled: SettledWorkflow[] = []

  for (const row of rows) {
    const settlement = settleStaleWorkflow(row, now, {
      ...(options.workflowStaleAfterMs ? { staleAfterMs: options.workflowStaleAfterMs } : {}),
    })
    if (!settlement) continue

    if (!options.dryRun) {
      const { error: writeError } = await db
        .from('workflows')
        .update({ status: settlement.status })
        .eq('id', row.id)
        .eq('status', row.status)

      if (writeError) {
        errors.push(`${row.id}: ${writeError.message ?? String(writeError)}`)
        continue
      }

      // Steps carry the explanation, because `workflows` has nowhere to put one.
      // A step left `pending` under a failed workflow is what the UI renders as
      // a spinner that never resolves.
      const { error: stepError } = await db
        .from('workflow_steps')
        .update({ status: SETTLED_STEP_STATUS, error: settlement.stepError })
        .eq('workflow_id', row.id)
        .in('status', ['pending', 'running'])

      if (stepError) errors.push(`${row.id} steps: ${stepError.message ?? String(stepError)}`)
    }

    settled.push({ id: row.id, ...settlement })
  }

  return { scanned: rows.length, settled, errors }
}

export async function reconcileStaleRuns(db: Db, options: ReconcileOptions = {}): Promise<ReconcileReport> {
  const now = options.now ?? new Date()
  const [sessions, workflows] = await Promise.all([
    reconcileStaleMeetingSessions(db, { ...options, now }),
    reconcileStaleWorkflows(db, { ...options, now }),
  ])
  return { now: now.toISOString(), dryRun: options.dryRun === true, sessions, workflows }
}

export { isUnfinishedStep }
