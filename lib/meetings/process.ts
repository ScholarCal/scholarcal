// PROTECTED SURFACE — do not change this without doing X.
// Invariant: artifact generation runs as durable, idempotent jobs (via
// artifactJobs) with observable attempts/errors — a stuck job must surface
// as failed/retrying, never as an indefinite spinner.
// Governing requirement(s): MTG-001, MTG-002, MTG-003 (docs/spec/meeting-capture-bots.md)
// Regression tests: lib/meetings/process.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11.

import { processMeetingActionItems, createFollowUpEvents, type ActionItem } from './actionItems'
import { attachMeetingToNote, loadMeetingArtifacts } from './meetingNote'
import { processMeetingRecommendations } from './recommendations'
import { processMeetingSummary } from './summary'
import { isAiAllowed } from '@/lib/privacy/aiConsent'
import { refreshKnowledgeIndexInBackground } from '@/lib/knowledge/hooks'
import { transcribeAudio } from './transcribe'
import {
  claimMeetingArtifactJob,
  completeMeetingArtifactJob,
  failMeetingArtifactJob,
  type MeetingArtifactKey,
} from './artifactJobs'

export type ProcessMeetingArtifactsOptions = {
  generate_summary?: boolean
  generate_recommendations?: boolean
  extract_action_items?: boolean
  create_follow_up_events?: boolean
  style?: 'briefing' | 'detailed' | 'bullet'
  audioBuffer?: Buffer
  audioFilename?: string
}

export type ProcessMeetingArtifactsResult = {
  followUpEventsCreated: number
  outcome: 'processed' | 'cached' | 'in_progress'
  retryAfterSeconds: number | null
}

type ArtifactExecution = {
  outcome: 'processed' | 'cached' | 'in_progress'
  result: Record<string, unknown>
  retryAfterSeconds: number | null
}

async function executeArtifact({
  db,
  meetingId,
  userId,
  artifactKey,
  work,
}: {
  db: any
  meetingId: string
  userId: string
  artifactKey: MeetingArtifactKey
  work: () => Promise<Record<string, unknown>>
}): Promise<ArtifactExecution> {
  const claim = await claimMeetingArtifactJob({ db, meetingId, userId, artifactKey })
  if (claim.outcome === 'succeeded') {
    return { outcome: 'cached', result: claim.result, retryAfterSeconds: null }
  }
  if (claim.outcome === 'processing') {
    return {
      outcome: 'in_progress',
      result: {},
      retryAfterSeconds: claim.retryAfterSeconds,
    }
  }
  if (claim.outcome === 'exhausted') {
    throw new Error(`MEETING_ARTIFACT_RETRY_EXHAUSTED:${artifactKey}`)
  }

  try {
    const result = await work()
    await completeMeetingArtifactJob({
      db,
      userId,
      jobId: claim.jobId,
      attemptToken: claim.attemptToken,
      result,
    })
    return { outcome: 'processed', result, retryAfterSeconds: null }
  } catch (error) {
    try {
      await failMeetingArtifactJob({
        db,
        userId,
        jobId: claim.jobId,
        attemptToken: claim.attemptToken,
        reason: error instanceof Error ? error.message : 'artifact_processing_failed',
      })
    } catch (settlementError) {
      console.error('[processMeetingArtifacts] failed to settle artifact claim', {
        meetingId,
        artifactKey,
        error: settlementError instanceof Error ? settlementError.message : String(settlementError),
      })
    }
    throw error
  }
}

/** The summary's one-line description, which titles the meeting's note. */
async function meetingHeadline(db: any, userId: string, meetingId: string): Promise<string | null> {
  try {
    const { data } = await db
      .from('meeting_summaries')
      .select('headline')
      .eq('meeting_id', meetingId)
      .eq('user_id', userId)
      .maybeSingle()
    return (data as { headline?: string | null } | null)?.headline ?? null
  } catch {
    return null
  }
}

/** Work that will not run must read as finished, never as an endless spinner. */
async function settleSkippedArtifacts(db: any, userId: string, meetingId: string): Promise<void> {
  for (const column of ['summary_status', 'recommendations_status']) {
    await db.from('meeting_sessions').update({ [column]: 'failed' })
      .eq('id', meetingId).eq('user_id', userId).in(column, ['pending', 'processing'])
  }
}

export async function processMeetingArtifacts({
  db,
  meetingId,
  userId,
  options,
}: {
  db: any
  meetingId: string
  userId: string
  options?: ProcessMeetingArtifactsOptions
}): Promise<ProcessMeetingArtifactsResult> {
  // SEC-018: a meeting that ends after its owner turned AI off keeps its
  // transcript but gets no AI-written artifacts.
  const aiAllowed = await isAiAllowed(userId)
  const generateSummary = aiAllowed && (options?.generate_summary ?? true)
  const generateRecommendations = aiAllowed && (options?.generate_recommendations ?? true)
  const extractActionItems = aiAllowed && (options?.extract_action_items ?? true)
  const createFollowUps = options?.create_follow_up_events ?? false
  const style = options?.style ?? 'briefing'

  const { data: meeting, error: meetingError } = await db
    .from('meeting_sessions')
    .select('id,usage_reservation_id,recording_quota_exempt_reason')
    .eq('id', meetingId)
    .eq('user_id', userId)
    .maybeSingle()

  if (meetingError) throw new Error(meetingError.message)
  if (!meeting) throw new Error('Meeting not found')
  if (!meeting.usage_reservation_id && meeting.recording_quota_exempt_reason !== 'note_import') {
    throw new Error('MEETING_RECORDED_QUOTA_REQUIRED')
  }

  if (!aiAllowed) await settleSkippedArtifacts(db, userId, meetingId)

  let processedArtifact = false
  let cachedArtifact = false
  let artifactInProgress = false
  let retryAfterSeconds: number | null = null

  const recordExecution = (execution: ArtifactExecution) => {
    processedArtifact ||= execution.outcome === 'processed'
    cachedArtifact ||= execution.outcome === 'cached'
    artifactInProgress ||= execution.outcome === 'in_progress'
    if (execution.retryAfterSeconds !== null) {
      retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, execution.retryAfterSeconds)
    }
  }

  // Legacy direct-audio callers get the same durable ownership guarantee as
  // the segment upload route. The public processing route itself sends no
  // audio, but keeping this claimed prevents future internal callers from
  // reintroducing an unmetered transcription retry.
  const audioBuffer = options?.audioBuffer
  const audioFilename = options?.audioFilename
  if (aiAllowed && audioBuffer && audioFilename) {
    const transcription = await executeArtifact({
      db,
      meetingId,
      userId,
      artifactKey: 'transcription',
      work: async () => {
        const { data: existingSegments, error: existingSegmentsError } = await db
          .from('meeting_transcript_segments')
          .select('segment_index')
          .eq('meeting_id', meetingId)
          .eq('user_id', userId)
          .limit(1)
        if (existingSegmentsError) throw new Error(existingSegmentsError.message)
        if (existingSegments?.length) return { reusedExistingTranscript: true }

        const transcript = await transcribeAudio(audioBuffer, audioFilename)
        const lines = transcript.split('\n').filter(Boolean)
        for (let i = 0; i < lines.length; i++) {
          const { error: upsertError } = await db.from('meeting_transcript_segments').upsert({
            meeting_id: meetingId,
            user_id: userId,
            segment_index: i,
            text: lines[i],
          })
          if (upsertError) throw new Error(upsertError.message)
        }
        await db.from('meeting_sessions').update({ transcript_status: 'ready' }).eq('id', meetingId).eq('user_id', userId)
        return { segmentCount: lines.length }
      },
    }).catch(async (error) => {
      await db.from('meeting_sessions').update({ transcript_status: 'failed' }).eq('id', meetingId).eq('user_id', userId)
      throw error
    })
    recordExecution(transcription)
  }

  const needsTranscript = generateSummary || generateRecommendations || extractActionItems
  if (needsTranscript) {
    const { data: transcriptSegments, error: transcriptError } = await db
      .from('meeting_transcript_segments')
      .select('segment_index')
      .eq('meeting_id', meetingId)
      .eq('user_id', userId)
      .limit(1)
    if (transcriptError) throw new Error(transcriptError.message)

    if (!transcriptSegments?.length) {
      return {
        followUpEventsCreated: 0,
        outcome: 'in_progress',
        retryAfterSeconds: retryAfterSeconds ?? 2,
      }
    }
  }

  try {
    if (generateSummary) {
      const execution = await executeArtifact({
        db,
        meetingId: meeting.id,
        userId,
        artifactKey: 'summary',
        work: async () => {
          await processMeetingSummary({ db, meetingId: meeting.id, userId, style })
          return { style }
        },
      })
      recordExecution(execution)
    }

    if (generateRecommendations) {
      const execution = await executeArtifact({
        db,
        meetingId: meeting.id,
        userId,
        artifactKey: 'recommendations',
        work: async () => {
          await processMeetingRecommendations({ db, meetingId: meeting.id, userId })
          return {}
        },
      })
      recordExecution(execution)
    }

    let actionItemsReady = !extractActionItems
    if (extractActionItems) {
      const execution = await executeArtifact({
        db,
        meetingId: meeting.id,
        userId,
        artifactKey: 'action_items',
        work: async () => {
          const items = await processMeetingActionItems({ db, meetingId: meeting.id, userId })
          return { count: items.length }
        },
      })
      recordExecution(execution)
      actionItemsReady = execution.outcome !== 'in_progress'
    }

    let followUpEventsCreated = 0
    if (createFollowUps && actionItemsReady) {
      const execution = await executeArtifact({
        db,
        meetingId: meeting.id,
        userId,
        artifactKey: 'follow_up_events',
        work: async () => {
          const { data: storedItems, error: actionItemsError } = await db
            .from('meeting_action_items')
            .select('owner_name,owner_email,task,due_at,deliverable,confidence')
            .eq('meeting_id', meeting.id)
            .eq('user_id', userId)
          if (actionItemsError) throw new Error(actionItemsError.message)

          const actionItems = (storedItems ?? []) as ActionItem[]
          const results = await createFollowUpEvents(db, userId, actionItems)
          return { created: results.filter((result) => result.success).length }
        },
      })
      recordExecution(execution)
      const created = Number(execution.result.created)
      followUpEventsCreated = Number.isFinite(created) && created >= 0 ? created : 0
    } else if (createFollowUps) {
      artifactInProgress = true
      retryAfterSeconds = Math.max(retryAfterSeconds ?? 0, 2)
    }

    if (artifactInProgress) {
      return {
        followUpEventsCreated,
        outcome: 'in_progress',
        retryAfterSeconds: retryAfterSeconds ?? 2,
      }
    }

    // Everything this meeting produced becomes one editable document on the
    // note it owns: summary, decisions, risks, recommendations, action items
    // and transcript. It happens here rather than inside processMeetingSummary
    // because recommendations and action items do not exist yet at that point,
    // and a note holding only the summary is a note missing most of the meeting.
    //
    // Best-effort: the artifacts are already saved by now, and a note write can
    // fail for reasons that have nothing to do with the meeting — a version
    // conflict from the user typing at that instant, a storage hiccup. None of
    // those should mark a meeting that transcribed perfectly well as failed.
    try {
      const artifacts = await loadMeetingArtifacts({ db, userId, meetingId: meeting.id })
      if (artifacts.summaryMarkdown) {
        await attachMeetingToNote({
          db,
          userId,
          meetingId: meeting.id,
          artifacts,
          title: (meeting as { title?: string | null }).title ?? null,
          headline: await meetingHeadline(db, userId, meeting.id),
          courseName: (meeting as { metadata?: { course_name?: string } | null }).metadata?.course_name ?? null,
          occurredAt: (meeting as { started_at?: string | null }).started_at ?? null,
        })
      }
    } catch (error) {
      console.warn('[meetings.process] could not write the meeting into its note', {
        meetingId: meeting.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }

    await db
      .from('meeting_sessions')
      .update({ status: 'completed' })
      .eq('id', meeting.id)
      .eq('user_id', userId)

    // The summary, transcript and note writes above were enqueued for the
    // knowledge index by their table triggers; index them now, after the
    // response, so the agent can search this meeting right away (KNW-004).
    // The hook drains on the admin client: `db` here may be the user's
    // RLS-bound client, which cannot read the service-role-only queue.
    refreshKnowledgeIndexInBackground({ userId })

    return {
      followUpEventsCreated,
      outcome: processedArtifact || !cachedArtifact ? 'processed' : 'cached',
      retryAfterSeconds: null,
    }
  } catch (error) {
    await db
      .from('meeting_sessions')
      .update({ status: 'failed' })
      .eq('id', meeting.id)
      .eq('user_id', userId)

    throw error
  }
}
