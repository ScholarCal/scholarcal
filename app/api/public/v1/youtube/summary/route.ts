import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { CreditError, type CreditHold, reserveCredits, videoGate } from '@/lib/credits/live'
import { NextResponse } from 'next/server'
import { isVideoSummariesEnabledOnServer, VIDEO_SUMMARIES_DISABLED_BODY } from '@/lib/videos/featureFlags'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { toMeetingError } from '@/lib/meetings/errors'
import { fetchYouTubeTranscript, parseYouTubeUrl } from '@/lib/meetings/youtube'
import { createMeetingFromTranscript } from '@/lib/meetings/youtubeSummary'
import { meterYoutubeSummary } from '@/lib/credits/meterCheckpoints'
import { deriveCreditOrigin } from '@/lib/credits/shadowMeter'
import { isWorkerRetryable } from '@/lib/meetings/transcript/diagnosis'
import { SUPADATA_NO_CAPTIONS_MARKER, supadataReportedNoCaptions } from '@/lib/meetings/transcript/recordedOutcome'
import { triggerYouTubeWorker } from '@/lib/meetings/youtubeWorkerAuth'
import { consumeMediaUsageForUser, evaluateMediaGate, mediaUsageSnapshot } from '@/lib/billing/mediaEntitlements'
import { publicMediaGatePayload, publicPlanLimitResponse } from '@/lib/billing/publicQuota'

export const dynamic = 'force-dynamic'

const schema = z.object({
  url: z.string().url(),
  title: z.string().min(1).max(200).optional(),
})

// Agent-facing YouTube ingest: an agent hands over a video URL and ScholarCal
// fetches the transcript, summarizes it, and stores it as a meeting the owner
// can read back via GET /api/public/v1/meetings/:id. A public video, so no
// third-party consent concern. Mirrors the session route's ingest (same gate,
// transcript fetch, worker fallback, and meeting creation) with an API key +
// agent:write instead of a session, and generates its own action id.
export async function POST(request: Request) {
  if (!isVideoSummariesEnabledOnServer()) {
    return NextResponse.json(VIDEO_SUMMARIES_DISABLED_BODY, { status: 503 })
  }
  let hold: CreditHold | null = null
  try {
    const supabase = createAdminClient()

    const auth = await validateApiKeyFromHeader(
      supabase,
      request.headers.get('authorization') ?? '',
    )
    if (!auth) {
      return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
    }
    if (!requireScope(auth.scopes, 'agent:write')) {
      return NextResponse.json({ error: 'Insufficient scopes: agent:write required' }, { status: 403 })
    }
    const aiDenied = await aiPermissionGate(auth.userId)
    if (aiDenied) return aiDenied

    const body = await request.json().catch(() => null)
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', code: 'YOUTUBE_SUMMARY_VALIDATION_FAILED' },
        { status: 400 },
      )
    }

    const db = supabase as any
    const userId = auth.userId
    const actionId = randomUUID()
    const videoId = parseYouTubeUrl(parsed.data.url).videoId
    const ingestionMethod = 'captions' as const

    hold = await reserveCredits({
      kind: 'youtube_summary', userId, key: 'public:' + (request.headers.get('idempotency-key') || actionId),
      agent: { keyId: auth.keyId, write: true },
    })
    const gate = hold ? videoGate(hold.tier) : await evaluateMediaGate(db, userId, 'youtube_single', 'public_api')
    if (!gate.ok) {
      // PRC-007: 403 UPGRADE_REQUIRED when the plan has no video allowance,
      // 402 QUOTA_EXCEEDED when this period's allowance is spent.
      const snapshot = gate.tier
        ? await mediaUsageSnapshot(db, userId, gate.tier, 'youtube_single').catch(() => null)
        : null
      const payload = publicMediaGatePayload(gate, snapshot, 'youtube_summaries', new URL(request.url).origin)
      const response = publicPlanLimitResponse(payload)
      return NextResponse.json(
        { ...payload, decision: gate.decision, reasonCode: gate.reasonCode },
        { status: response.status },
      )
    }

    let transcript: string
    try {
      const yt = await fetchYouTubeTranscript(parsed.data.url)
      transcript = yt.transcript
    } catch (err) {
      const meetingErr = toMeetingError(err, 'YOUTUBE_TRANSCRIPT_UNAVAILABLE')
      // A removed/unavailable video the worker can't help with surfaces now;
      // otherwise queue it for the worker, which can carry credentials this
      // request cannot.
      if (!isWorkerRetryable(meetingErr)) throw meetingErr

      const { data: job, error: jobError } = await db
        .from('youtube_summary_jobs')
        .insert({
          user_id: userId,
          playlist_url: parsed.data.url,
          source_url: parsed.data.url,
          job_type: 'single',
          action_id: actionId,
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
        user_id: userId,
        video_id: videoId,
        video_url: parsed.data.url,
        title: parsed.data.title ?? videoId,
        status: 'queued',
        // Supadata's "no captions" is billed; recording it lets the worker's
        // captions route skip asking again for this item (MTG-015).
        ...(supadataReportedNoCaptions(meetingErr) ? { ingestion_method: SUPADATA_NO_CAPTIONS_MARKER } : {}),
      })
      if (itemError) {
        await db.from('youtube_summary_jobs').delete().eq('id', job.id).eq('user_id', userId)
        throw new Error(itemError.message)
      }

      try {
        if (hold) hold.handToWorker()
        else await consumeMediaUsageForUser(db, userId, 'youtube_single', gate, 'youtube_job', job.id)
      } catch (usageError) {
        await db.from('youtube_summary_jobs').delete().eq('id', job.id).eq('user_id', userId)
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
      userId,
      title: parsed.data.title ?? `YouTube Summary: ${videoId}`,
      sourceMeta: {
        youtube_url: parsed.data.url,
        youtube_video_id: videoId,
        youtube_ingestion_method: ingestionMethod,
      },
      transcript,
    })

    // Service-role client: record usage with an explicit owner id (the
    // auth.uid()-based RPC cannot see API-key callers).
    if (hold) await hold.settle()
    else await consumeMediaUsageForUser(db, userId, 'youtube_single', gate, 'meeting_session', out.meetingId)
    // CRD-001 shadow meter: this route only accepts agent API keys.
    if (!hold) meterYoutubeSummary({ userId, meetingId: out.meetingId, origin: deriveCreditOrigin('api_key'), source: 'public_api', ingestionMethod })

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
    return NextResponse.json({ error: err.message, code: err.code, details: err.details ?? null }, { status: 500 })
  } finally {
    await hold?.release()
  }
}
