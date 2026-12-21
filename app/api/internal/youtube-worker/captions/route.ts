import { NextResponse } from 'next/server'
import { z } from 'zod'
import { toMeetingError } from '@/lib/meetings/errors'
import { fetchYouTubeTranscript } from '@/lib/meetings/youtube'
import { isYouTubeWorkerAuthorized } from '@/lib/meetings/youtubeWorkerAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { TranscriptResolver } from '@/lib/meetings/transcript/TranscriptResolver'
import {
  SUPADATA_NO_CAPTIONS_MARKER,
  sourcesAfterSupadataNoCaptions,
  supadataReportedNoCaptions,
} from '@/lib/meetings/transcript/recordedOutcome'

// item_id is optional so a worker that predates it keeps working (it just
// cannot reuse an earlier Supadata answer).
const schema = z.object({ url: z.string().url(), item_id: z.string().uuid().optional() })

const FALLBACK_CODES = new Set([
  'YOUTUBE_TRANSCRIPT_UNAVAILABLE',
  'YOUTUBE_TRANSCRIPT_BLOCKED',
  'YOUTUBE_TRANSCRIPT_NETWORK',
])

export const dynamic = 'force-dynamic'

const ITEMS = 'youtube_summary_job_items'

/** Whether Supadata already said this item's video has no captions (MTG-015). Best effort. */
async function supadataNoCaptionsRecorded(db: any, itemId: string): Promise<boolean> {
  try {
    const { data } = await db.from(ITEMS).select('ingestion_method').eq('id', itemId).maybeSingle()
    return data?.ingestion_method === SUPADATA_NO_CAPTIONS_MARKER
  } catch {
    return false
  }
}

async function recordSupadataNoCaptions(db: any, itemId: string): Promise<void> {
  try {
    await db.from(ITEMS)
      .update({ ingestion_method: SUPADATA_NO_CAPTIONS_MARKER })
      .eq('id', itemId)
      .eq('status', 'processing')
  } catch {
    // Losing the marker only costs one more Supadata request on a retry.
  }
}

export async function POST(request: Request) {
  if (!isYouTubeWorkerAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid YouTube URL' }, { status: 400 })

  const itemId = parsed.data.item_id
  const db = itemId ? createAdminClient() as any : null
  const recorded = db && itemId ? await supadataNoCaptionsRecorded(db, itemId) : false

  try {
    // Supadata bills the "no captions" answer too, so once it has been given
    // for this item it is replayed rather than asked again.
    const result = recorded
      ? await fetchYouTubeTranscript(parsed.data.url, new TranscriptResolver(sourcesAfterSupadataNoCaptions()))
      : await fetchYouTubeTranscript(parsed.data.url)
    return NextResponse.json({ transcript: result.transcript, ingestion_method: 'captions' })
  } catch (error) {
    const meetingError = toMeetingError(error, 'YOUTUBE_TRANSCRIPT_UNAVAILABLE')
    if (db && itemId && !recorded && supadataReportedNoCaptions(meetingError)) {
      await recordSupadataNoCaptions(db, itemId)
    }
    // 404 tells the worker "no captions from here, try audio". A refusal or a
    // transport failure is exactly when the worker's own path may still work,
    // so they fall back too instead of failing the item with a 502.
    if (FALLBACK_CODES.has(meetingError.code)) {
      return NextResponse.json({ error: meetingError.message, code: meetingError.code }, { status: 404 })
    }
    // 410: the video itself is gone or private. The worker treats this as final.
    if (meetingError.code === 'YOUTUBE_VIDEO_UNAVAILABLE') {
      return NextResponse.json({ error: meetingError.message, code: meetingError.code }, { status: 410 })
    }
    return NextResponse.json({ error: meetingError.message, code: meetingError.code }, { status: 502 })
  }
}
