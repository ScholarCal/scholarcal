import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { stopMeetingSchema } from '@/lib/meetings/schema'
import { isMeetingsV1Enabled } from '@/lib/meetings/featureFlags'
import { getMeetingsProvider } from '@/lib/meetings/provider'
import { processMeetingArtifacts } from '@/lib/meetings/process'

export const dynamic = 'force-dynamic'

/**
 * Settle the transcript from whatever durable rows arrived.
 *
 * "No transcript rows" used to mean `failed`, which conflated two very different
 * outcomes: transcription broke, and nobody spoke. A recording with no speech
 * was reported as a failure next to a Reprocess button that could only produce
 * the same empty result. The audio pipeline already tells them apart — it
 * settles a benign empty segment as `succeeded` — so this reads that verdict
 * rather than inferring one from the absence of rows.
 */
async function finalTranscriptStatus(
  db: any,
  meetingId: string,
  userId: string,
): Promise<'ready' | 'failed' | 'empty'> {
  const { data, error } = await db
    .from('meeting_transcript_segments')
    .select('segment_index')
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .limit(1)
  if (error) throw new Error(error.message ?? 'Could not inspect transcript segments')
  if (data?.length) return 'ready'

  const { data: jobs, error: jobsError } = await db
    .from('meeting_audio_segment_jobs')
    .select('status')
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
  // A lookup failure must not upgrade a real problem into a benign one.
  if (jobsError) return 'failed'

  const settled = (jobs ?? []) as Array<{ status: string }>
  const everySegmentSucceeded = settled.length > 0
    && settled.every((job) => job.status === 'succeeded')

  // Audio arrived and transcribed cleanly, yet produced no text: silence.
  return everySegmentSucceeded ? 'empty' : 'failed'
}

export async function POST(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  try {
    const { meetingId } = await params
    if (!isMeetingsV1Enabled()) {
      return NextResponse.json({ error: 'Meetings feature disabled', code: 'MEETINGS_DISABLED' }, { status: 503 })
    }

    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized', code: 'AUTH_REQUIRED' }, { status: 401 })
    }
    const { supabase, user } = auth

    const body = await request.json().catch(() => ({}))
    const parsed = stopMeetingSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
    }

    const db = supabase as any
    const { data: meeting, error: meetingError } = await db
      .from('meeting_sessions')
      .select('id,user_id,status,stopped_at,metadata,transcript_status')
      .eq('id', meetingId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (meetingError) {
      return NextResponse.json({ error: meetingError.message }, { status: 500 })
    }

    if (!meeting) {
      return NextResponse.json({ error: 'Meeting not found' }, { status: 404 })
    }

    // Teardown requests may arrive after a successful stop (for example while
    // a React tree is unmounting). Guard before touching the external provider
    // so stale cleanup can never undo or re-stop a finalized session.
    if (!parsed.data.finalize && meeting.status === 'canceled') {
      return NextResponse.json({
        success: true,
        code: 'MEETING_CANCELED',
        idempotent: true,
        data: { meeting_id: meeting.id, status: 'canceled', stopped_at: meeting.stopped_at },
      })
    }
    if (!parsed.data.finalize && meeting.status !== 'recording') {
      return NextResponse.json({
        error: 'This meeting has already been finalized and cannot be canceled.',
        code: 'MEETING_ALREADY_FINALIZED',
      }, { status: 409 })
    }

    const metadata = (meeting.metadata as { external_session_id?: string; external_provider?: string } | null) ?? null
    const externalSessionId = String(metadata?.external_session_id ?? meeting.id)
    const externalProvider = String(metadata?.external_provider ?? 'noop')

    const provider = externalProvider === 'meetily'
      ? getMeetingsProvider()
      : {
        stop: async () => ({
          stopped_at: new Date().toISOString(),
          status: 'processing' as const,
        }),
      }
    const stopped = await provider.stop(externalSessionId, parsed.data)

    if (!parsed.data.finalize) {
      const { error: cancelError } = await db
        .from('meeting_sessions')
        .update({
          status: 'canceled',
          stopped_at: stopped.stopped_at,
          transcript_status: 'failed',
          summary_status: 'pending',
          recommendations_status: 'pending',
          metadata: {
            ...(meeting.metadata ?? {}),
            terminal_reason: 'recording_canceled_before_audio_finalize',
          },
        })
        .eq('id', meeting.id)
        .eq('user_id', user.id)

      if (cancelError) {
        return NextResponse.json({ error: cancelError.message ?? 'Failed to cancel meeting state' }, { status: 500 })
      }

      console.info('[meetings.stop]', { code: 'MEETING_CANCELED', userId: user.id, meetingId: meeting.id })
      return NextResponse.json({
        success: true,
        code: 'MEETING_CANCELED',
        data: { meeting_id: meeting.id, status: 'canceled', stopped_at: stopped.stopped_at },
      })
    }

    let transcriptStatus = meeting.transcript_status === 'ready' || meeting.transcript_status === 'failed'
      ? meeting.transcript_status
      : 'processing'

    // A browser client using client_will_process waits for every real audio
    // upload before stopping. Finalize from durable transcript rows here so it
    // never has to upload a fake/empty media segment merely to change state.
    if (
      externalProvider !== 'meetily'
      && parsed.data.finalize
      && parsed.data.client_will_process
      && transcriptStatus === 'processing'
    ) {
      transcriptStatus = await finalTranscriptStatus(db, meeting.id, user.id)
    }

    const transcriptFailed = transcriptStatus === 'failed'
    // Silence is terminal but not an error: the recording worked, there was
    // simply nothing in it, so there is no artifact work left to wait on.
    const transcriptEmpty = transcriptStatus === 'empty'
    const { error: stopUpdateError } = await db
      .from('meeting_sessions')
      .update({
        status: transcriptFailed ? 'failed' : transcriptEmpty ? 'completed' : 'processing',
        stopped_at: stopped.stopped_at,
        // A browser/extension recorder normally uploads and awaits its final
        // chunk before calling stop. Do not regress that terminal state back
        // to processing or the artifact worker waits for a transition that
        // will never arrive.
        transcript_status: transcriptStatus,
        summary_status: transcriptFailed ? 'failed'
          : transcriptEmpty ? 'empty'
          : parsed.data.generate_summary ? 'processing' : 'pending',
        recommendations_status: transcriptFailed ? 'failed'
          : transcriptEmpty ? 'empty'
          : parsed.data.generate_recommendations ? 'processing' : 'pending',
        metadata: {
          ...(meeting.metadata ?? {}),
          processing_options: {
            generate_summary: parsed.data.generate_summary,
            generate_recommendations: parsed.data.generate_recommendations,
            extract_action_items: true,
            style: 'briefing',
          },
        },
      })
      .eq('id', meeting.id)
      .eq('user_id', user.id)

    if (stopUpdateError) {
      return NextResponse.json({ error: stopUpdateError.message ?? 'Failed to update meeting state' }, { status: 500 })
    }

    if (transcriptEmpty && parsed.data.client_will_process) {
      console.info('[meetings.stop] recording captured no speech', { meetingId: meeting.id })
      return NextResponse.json({
        success: true,
        code: 'MEETING_NO_SPEECH',
        data: { meeting_id: meeting.id, status: 'completed', stopped_at: stopped.stopped_at },
      })
    }

    if (transcriptFailed && parsed.data.client_will_process) {
      console.warn('[meetings.stop] browser finalized without transcript rows', { meetingId: meeting.id })
      return NextResponse.json({
        error: 'No transcribed meeting audio was received. Check the selected audio source and retry the recording.',
        code: 'MEETING_TRANSCRIPT_EMPTY',
        data: { meeting_id: meeting.id, status: 'failed', stopped_at: stopped.stopped_at },
      }, { status: 422 })
    }

    // Fire-and-forget: trigger processing after waiting for transcript readiness.
    // The client uploads the final audio chunk in parallel with this stop request,
    // so transcript_status may still be 'processing'. Poll briefly to let it settle.
    if (externalProvider !== 'meetily' && !parsed.data.client_will_process) {
      void (async () => {
        try {
          // Wait up to 15s for transcript to become ready
          let transcriptReady = meeting.transcript_status === 'ready'
          let transcriptSettled = transcriptReady || meeting.transcript_status === 'failed'
          for (let i = 0; i < 15 && !transcriptSettled; i++) {
            await new Promise((r) => setTimeout(r, 1000))
            const { data: check } = await db
              .from('meeting_sessions')
              .select('transcript_status')
              .eq('id', meeting.id)
              .eq('user_id', user.id)
              .maybeSingle()
            if (check?.transcript_status === 'ready' || check?.transcript_status === 'failed') {
              transcriptReady = check.transcript_status === 'ready'
              transcriptSettled = true
            }
          }

          if (!transcriptSettled) {
            // An orphaned browser panel may disappear without a final chunk.
            // Once the bounded upload grace period ends, settle from whatever
            // durable transcript rows arrived instead of waiting forever.
            const settledStatus = await finalTranscriptStatus(db, meeting.id, user.id)
            transcriptReady = settledStatus === 'ready'
            const { error: settleError } = await db
              .from('meeting_sessions')
              .update({ transcript_status: settledStatus })
              .eq('id', meeting.id)
              .eq('user_id', user.id)
            if (settleError) throw new Error(settleError.message ?? 'Could not finalize transcript state')
            console.warn('[meetings.stop] transcript upload grace period ended', {
              meetingId: meeting.id,
              transcriptStatus: settledStatus,
            })
          }

          if (!transcriptReady) {
            console.warn('[meetings.stop] proceeding without a ready transcript', { meetingId: meeting.id })
          }

          await processMeetingArtifacts({
            db,
            meetingId: meeting.id,
            userId: user.id,
            options: {
              generate_summary: parsed.data.generate_summary,
              generate_recommendations: parsed.data.generate_recommendations,
            },
          })
        } catch (err) {
          console.error('[meetings.stop] processing failed', { meetingId: meeting.id, error: err instanceof Error ? err.message : String(err) })
        }
      })()
    }

    console.info('[meetings.stop]', { code: 'MEETING_STOP_OK', userId: user.id, meetingId: meeting.id })
    return NextResponse.json({
      success: true,
      code: 'MEETING_STOP_OK',
      data: {
        meeting_id: meeting.id,
        status: 'processing',
        stopped_at: stopped.stopped_at,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to stop meeting'
    console.error('[meetings.stop.error]', { code: 'MEETING_STOP_FAILED', error: message })
    return NextResponse.json({ error: message, code: 'MEETING_STOP_FAILED' }, { status: 500 })
  }
}
