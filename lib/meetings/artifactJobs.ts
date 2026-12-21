// PROTECTED SURFACE — do not change this without doing X.
// Invariant: claim/complete/fail semantics must stay idempotent — repeated
// claims of the same job return the original outcome, never double-run work
// or silently drop a failure.
// Governing requirement(s): MTG-003, BOT-008 (docs/spec/meeting-capture-bots.md)
// Regression tests: lib/meetings/artifactJobs.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.

export type MeetingArtifactKey =
  | 'transcription'
  | 'summary'
  | 'recommendations'
  | 'action_items'
  | 'follow_up_events'

export type MeetingArtifactClaim = {
  outcome: 'claimed' | 'succeeded' | 'processing' | 'exhausted'
  jobId: string
  attemptToken: string
  result: Record<string, unknown>
  retryAfterSeconds: number | null
}

function artifactRpcError(operation: string, error: unknown): Error {
  const message = error && typeof error === 'object' && 'message' in error
    ? String((error as { message?: unknown }).message ?? 'unknown error')
    : String(error ?? 'unknown error')
  return new Error(`MEETING_ARTIFACT_${operation}_FAILED:${message}`)
}

export async function claimMeetingArtifactJob({
  db,
  userId,
  meetingId,
  artifactKey,
}: {
  db: any
  userId: string
  meetingId: string
  artifactKey: MeetingArtifactKey
}): Promise<MeetingArtifactClaim> {
  const attemptToken = crypto.randomUUID()
  const { data, error } = await db.rpc('claim_meeting_artifact_job', {
    p_user_id: userId,
    p_meeting_id: meetingId,
    p_artifact_key: artifactKey,
    p_attempt_token: attemptToken,
  })
  if (error) throw artifactRpcError('CLAIM', error)

  const row = data && typeof data === 'object' ? data as Record<string, unknown> : null
  const outcome = String(row?.outcome ?? '')
  const jobId = String(row?.jobId ?? '')
  if (!jobId || !['claimed', 'succeeded', 'processing', 'exhausted'].includes(outcome)) {
    throw new Error('MEETING_ARTIFACT_CLAIM_INVALID_RESPONSE')
  }

  const retryAfter = Number(row?.retryAfterSeconds)
  return {
    outcome: outcome as MeetingArtifactClaim['outcome'],
    jobId,
    attemptToken,
    result: row?.result && typeof row.result === 'object'
      ? row.result as Record<string, unknown>
      : {},
    retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  }
}

export async function completeMeetingArtifactJob({
  db,
  userId,
  jobId,
  attemptToken,
  result = {},
}: {
  db: any
  userId: string
  jobId: string
  attemptToken: string
  result?: Record<string, unknown>
}): Promise<void> {
  const { data, error } = await db.rpc('complete_meeting_artifact_job', {
    p_user_id: userId,
    p_job_id: jobId,
    p_attempt_token: attemptToken,
    p_result: result,
  })
  if (error) throw artifactRpcError('COMPLETE', error)
  if (!data || typeof data !== 'object' || (data as Record<string, unknown>).completed !== true) {
    throw new Error('MEETING_ARTIFACT_COMPLETE_STALE_CLAIM')
  }
}

export async function failMeetingArtifactJob({
  db,
  userId,
  jobId,
  attemptToken,
  reason,
}: {
  db: any
  userId: string
  jobId: string
  attemptToken: string
  reason: string
}): Promise<void> {
  const { data, error } = await db.rpc('fail_meeting_artifact_job', {
    p_user_id: userId,
    p_job_id: jobId,
    p_attempt_token: attemptToken,
    p_reason: reason.slice(0, 500),
  })
  if (error) throw artifactRpcError('FAIL', error)
  if (!data || typeof data !== 'object' || (data as Record<string, unknown>).failed !== true) {
    throw new Error('MEETING_ARTIFACT_FAIL_STALE_CLAIM')
  }
}
