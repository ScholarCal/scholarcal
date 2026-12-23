import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { CreditError, type CreditHold, reserveCredits, videoGate } from '@/lib/credits/live'
import { NextResponse } from 'next/server'
import { isVideoSummariesEnabledOnServer, VIDEO_SUMMARIES_DISABLED_BODY } from '@/lib/videos/featureFlags'
import { z } from 'zod'

import { toMeetingError } from '@/lib/meetings/errors'
import { fetchYouTubeTranscript, parseYouTubeUrl } from '@/lib/meetings/youtube'
import { createMeetingFromTranscript } from '@/lib/meetings/youtubeSummary'
import { meterYoutubeSummary } from '@/lib/credits/meterCheckpoints'
import { isWorkerRetryable } from '@/lib/meetings/transcript/diagnosis'
import { SUPADATA_NO_CAPTIONS_MARKER, supadataReportedNoCaptions } from '@/lib/meetings/transcript/recordedOutcome'
import { triggerYouTubeWorker } from '@/lib/meetings/youtubeWorkerAuth'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { consumeMediaUsage, evaluateMediaGate } from '@/lib/billing/mediaEntitlements'

const schema = z.object({
  intent: z.literal('summarize_youtube'),
  action_id: z.string().uuid(),
  url: z.string().url(),
  title: z.string().min(1).max(200).optional(),
})

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!isVideoSummariesEnabledOnServer()) {
    return NextResponse.json(VIDEO_SUMMARIES_DISABLED_BODY, { status: 503 })
  }
  let hold: CreditHold | null = null
  try {
    const auth = await authenticateRequest(request)

    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized', code: 'YOUTUBE_SUMMARY_UNAUTHORIZED' }, { status: 401 })
    }
    const { supabase, user } = auth
    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied

    const body = await request.json().catch(() => null)
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Validation failed', code: 'YOUTUBE_SUMMARY_VALIDATION_FAILED' }, { status: 400 })
    }

    console.info('[meetings.youtube.summary] explicit action accepted', {
      actionId: parsed.data.action_id,
      userId: user.id,
    })

    const db = supabase as any
    hold = await reserveCredits({
      kind: 'youtube_summary', userId: user.id, key: 'app:' + parsed.data.action_id,
    })
    const gate = hold ? videoGate(hold.tier) : await evaluateMediaGate(db, user.id, 'youtube_single', 'meetings')
    if (!gate.ok) {
      return NextResponse.json({
        error: 'FEATURE_GATED',
        code: 'YOUTUBE_SUMMARY_GATED',
        feature: 'youtube_single',
        decision: gate.decision,
        reasonCode: gate.reasonCode,
      }, { status: gate.decision === 'quota_exceeded' ? 429 : 403 })
    }

    let transcript: string
    const videoId = parseYouTubeUrl(parsed.data.url).videoId
    const ingestionMethod = 'captions' as const

    try {
      const yt = await fetchYouTubeTranscript(parsed.data.url)
      transcript = yt.transcript
    } catch (err) {
      const meetingErr = toMeetingError(err, 'YOUTUBE_TRANSCRIPT_UNAVAILABLE')
      // The resolver says whether the worker — which can carry credentials this
      // request cannot — could still succeed. A removed video says no, and must
      // surface immediately rather than sitting in a queue that cannot help it.
      if (!isWorkerRetryable(meetingErr)) throw meetingErr

      const { data: job, error: jobError } = await db
        .from('youtube_summary_jobs')
        .insert({
          user_id: user.id,
          playlist_url: parsed.data.url,
          source_url: parsed.data.url,
          job_type: 'single',
          action_id: parsed.data.action_id,
          status: 'queued',
          total_items: 1,
          queue_tier: gate.queueTier,
          available_after: gate.availableAfter,
          estimated_ready_at: gate.estimatedReadyAt,
          gated_by_plan: gate.decision !== 'allowed',
          feature: 'youtube_single',
        })
        .select('id')
        .single()
      if (jobError || !job?.id) throw new Error(jobError?.message ?? 'Could not queue YouTube fallback')

      const { error: itemError } = await db.from('youtube_summary_job_items').insert({
        ...(hold ? { id: hold.id, credit_reserved: true } : {}),
        job_id: job.id,
        user_id: user.id,
        video_id: videoId,
        video_url: parsed.data.url,
        title: parsed.data.title ?? videoId,
        status: 'queued',
        // Supadata's "no captions" is billed; recording it lets the worker's
        // captions route skip asking again for this item (MTG-015).
        ...(supadataReportedNoCaptions(meetingErr) ? { ingestion_method: SUPADATA_NO_CAPTIONS_MARKER } : {}),
      })
      if (itemError) {
        await db.from('youtube_summary_jobs').delete().eq('id', job.id).eq('user_id', user.id)
        throw new Error(itemError.message)
      }

      try {
        if (hold) hold.handToWorker()
        else await consumeMediaUsage(db, user.id, 'youtube_single', gate, 'youtube_job', job.id)
      } catch (usageError) {
        await db.from('youtube_summary_jobs').delete().eq('id', job.id).eq('user_id', user.id)
        throw usageError
      }
      if (!gate.availableAfter) void triggerYouTubeWorker()

      return NextResponse.json({
        success: true,
        code: 'YOUTUBE_SUMMARY_JOB_QUEUED',
        job_id: job.id,
        video_id: videoId,
        status: 'queued',
        queue_tier: gate.queueTier,
        available_after: gate.availableAfter,
        estimated_ready_at: gate.estimatedReadyAt,
      }, { status: 202 })
    }

    const out = await createMeetingFromTranscript({
      db,
      userId: user.id,
      title: parsed.data.title ?? `YouTube Summary: ${videoId}`,
      sourceMeta: {
        youtube_url: parsed.data.url,
        youtube_video_id: videoId,
        youtube_ingestion_method: ingestionMethod,
      },
      transcript,
    })

    if (hold) await hold.settle()
    else await consumeMediaUsage(db, user.id, 'youtube_single', gate, 'meeting_session', out.meetingId)
    // CRD-001 shadow meter (cookie session: the app).
    if (!hold) meterYoutubeSummary({ userId: user.id, meetingId: out.meetingId, origin: 'app', source: 'app', ingestionMethod })

    return NextResponse.json({
      success: true,
      code: 'YOUTUBE_SUMMARY_OK',
      meeting_id: out.meetingId,
      transcript_segments: out.segmentCount,
      video_id: videoId,
      ingestion_method: ingestionMethod,
      queue_tier: gate.queueTier,
      decision: gate.decision,
    })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    const err = toMeetingError(error, 'YOUTUBE_SUMMARY_INTERNAL_ERROR')
    console.error('[meetings.youtube.summary] request failed', {
      code: err.code,
      message: err.message,
    })
    return NextResponse.json({ error: err.message, code: err.code, details: err.details ?? null }, { status: 500 })
  } finally {
    await hold?.release()
  }
}
