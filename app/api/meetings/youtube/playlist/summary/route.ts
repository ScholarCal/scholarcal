import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { CreditError, type CreditHold, creditsLive, reserveCredits, videoGate } from '@/lib/credits/live'
import { NextResponse } from 'next/server'
import { isVideoSummariesEnabledOnServer, VIDEO_SUMMARIES_DISABLED_BODY } from '@/lib/videos/featureFlags'
import { z } from 'zod'

import { fetchPlaylistVideos } from '@/lib/meetings/youtubePlaylist'
import { toMeetingError } from '@/lib/meetings/errors'
import { triggerYouTubeWorker } from '@/lib/meetings/youtubeWorkerAuth'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { consumeMediaUsage, evaluateMediaGate } from '@/lib/billing/mediaEntitlements'

const schema = z.object({
  playlist_url: z.string().url(),
  // Each item is a separate download + transcription + summarisation, so this
  // number is the real cost multiplier on a playlist job — a "playlist" at 20
  // costs twenty times a single video. Capped at 10 with a default of 5.
  max_items: z.number().int().min(1).max(10).optional().default(5),
})

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!isVideoSummariesEnabledOnServer()) {
    return NextResponse.json(VIDEO_SUMMARIES_DISABLED_BODY, { status: 503 })
  }
  const holds: CreditHold[] = []
  try {
    const auth = await authenticateRequest(request)
    if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'YOUTUBE_PLAYLIST_UNAUTHORIZED' }, { status: 401 })
    const { supabase, user } = auth
    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied

    const body = await request.json().catch(() => null)
    const parsed = schema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'Validation failed', code: 'YOUTUBE_PLAYLIST_VALIDATION_FAILED' }, { status: 400 })

    const db = supabase as any
    const live = creditsLive(user.id)
    const gate = live ? videoGate(await resolveFreshBillingTier(user.id)) : await evaluateMediaGate(db, user.id, 'youtube_playlist', 'meetings')
    if (!gate.ok) {
      return NextResponse.json({
        error: 'FEATURE_GATED',
        code: 'YOUTUBE_PLAYLIST_GATED',
        feature: 'youtube_playlist',
        decision: gate.decision,
        reasonCode: gate.reasonCode,
      }, { status: gate.decision === 'quota_exceeded' ? 429 : 403 })
    }

    const { playlistId, videos } = await fetchPlaylistVideos(parsed.data.playlist_url, parsed.data.max_items)

    if (live) {
      const key = request.headers.get('idempotency-key') || crypto.randomUUID()
      for (const video of videos) {
        const hold = await reserveCredits({
          userId: user.id, kind: 'youtube_summary', key: 'playlist:' + key + ':' + video.videoId,
        })
        if (!hold) throw new CreditError('CREDIT_UNAVAILABLE')
        holds.push(hold)
      }
    }
    const { data: job, error: jobError } = await db
      .from('youtube_summary_jobs')
      .insert({
        user_id: user.id,
        playlist_url: parsed.data.playlist_url,
        playlist_id: playlistId,
        source_url: parsed.data.playlist_url,
        job_type: 'playlist',
        status: 'queued',
        total_items: videos.length,
        queue_tier: gate.queueTier,
        available_after: gate.availableAfter,
        estimated_ready_at: gate.estimatedReadyAt,
        gated_by_plan: gate.decision !== 'allowed',
        feature: 'youtube_playlist',
      })
      .select('id')
      .single()

    if (jobError || !job?.id) return NextResponse.json({ error: jobError?.message ?? 'Failed to create job', code: 'YOUTUBE_PLAYLIST_JOB_CREATE_FAILED' }, { status: 500 })

    const { error: itemsError } = await db.from('youtube_summary_job_items').insert(
      videos.map((v, i) => ({
        ...(live ? { id: holds[i].id, credit_reserved: true } : {}),
        job_id: job.id,
        user_id: user.id,
        video_id: v.videoId,
        video_url: v.url,
        title: v.title,
        status: 'queued',
      })),
    )
    if (itemsError) {
      await db.from('youtube_summary_jobs').delete().eq('id', job.id).eq('user_id', user.id)
      throw new Error(itemsError.message)
    }

    try {
      if (live) holds.forEach(hold => hold.handToWorker())
      else await consumeMediaUsage(db, user.id, 'youtube_playlist', gate, 'youtube_job', job.id)
    } catch (usageError) {
      await db.from('youtube_summary_jobs').delete().eq('id', job.id).eq('user_id', user.id)
      throw usageError
    }

    if (!gate.availableAfter) {
      void triggerYouTubeWorker()
    }

    return NextResponse.json({
      success: true,
      code: 'YOUTUBE_PLAYLIST_JOB_QUEUED',
      job_id: job.id,
      total_items: videos.length,
      queue_tier: gate.queueTier,
      available_after: gate.availableAfter,
      estimated_ready_at: gate.estimatedReadyAt,
      decision: gate.decision,
    }, { status: 202 })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    const err = toMeetingError(error, 'YOUTUBE_PLAYLIST_INTERNAL_ERROR')
    return NextResponse.json({ error: err.message, code: err.code, details: err.details ?? null }, { status: 500 })
  } finally {
    await Promise.all(holds.map(hold => hold.release()))
  }
}
