import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { createMeetingFromTranscript } from '@/lib/meetings/youtubeSummary'
import { isYouTubeWorkerAuthorized } from '@/lib/meetings/youtubeWorkerAuth'
import { meterYoutubeSummary } from '@/lib/credits/meterCheckpoints'

const schema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('completed'),
    item_id: z.string().uuid(),
    lease_token: z.string().uuid(),
    transcript: z.string().min(1).max(2_000_000),
    ingestion_method: z.enum(['captions', 'whisper_fallback']),
  }),
  z.object({
    status: z.literal('failed'),
    item_id: z.string().uuid(),
    lease_token: z.string().uuid(),
    error: z.string().min(1).max(2000),
  }),
])

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  if (!isYouTubeWorkerAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid worker result' }, { status: 400 })

  const db = createAdminClient() as any
  const { data: item, error: itemError } = await db
    .from('youtube_summary_job_items')
    .select('*')
    .eq('id', parsed.data.item_id)
    .maybeSingle()
  if (itemError) return NextResponse.json({ error: itemError.message }, { status: 500 })
  if (!item) return NextResponse.json({ error: 'Queue item not found' }, { status: 404 })
  if (item.status === 'completed' && item.meeting_id) {
    return NextResponse.json({ success: true, meeting_id: item.meeting_id, idempotent: true })
  }
  if (item.status !== 'processing' || item.lease_token !== parsed.data.lease_token) {
    return NextResponse.json({ error: 'Worker lease is no longer active' }, { status: 409 })
  }

  // Select by the durable enqueue decision, even if the flag changed.
  const finish = item.credit_reserved ? 'credit_finish_video' : 'settle_youtube_summary_item'
  if (parsed.data.status === 'failed') {
    const { data: settled, error } = await db.rpc(finish, {
      p_item_id: item.id,
      p_lease_token: parsed.data.lease_token,
      p_status: 'failed',
      p_meeting_id: null,
      p_error: parsed.data.error,
      p_ingestion_method: null,
    })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: Boolean(settled) })
  }

  const { data: existing } = await db
    .from('meeting_sessions')
    .select('id')
    .eq('user_id', item.user_id)
    .contains('metadata', { youtube_job_item_id: item.id })
    .maybeSingle()

  const meetingId = existing?.id ?? (await createMeetingFromTranscript({
    db,
    userId: item.user_id,
    title: item.title ? `YouTube: ${item.title}` : `YouTube Summary: ${item.video_id}`,
    sourceMeta: {
      youtube_url: item.video_url,
      youtube_video_id: item.video_id,
      youtube_job_id: item.job_id,
      youtube_job_item_id: item.id,
      youtube_ingestion_method: parsed.data.ingestion_method,
    },
    transcript: parsed.data.transcript,
  })).meetingId

  const { data: settled, error: settleError } = await db.rpc(finish, {
    p_item_id: item.id,
    p_lease_token: parsed.data.lease_token,
    p_status: 'completed',
    p_meeting_id: meetingId,
    p_error: null,
    p_ingestion_method: parsed.data.ingestion_method,
  })
  if (settleError) return NextResponse.json({ error: settleError.message }, { status: 500 })
  if (!settled) return NextResponse.json({ error: 'Worker lease expired before completion' }, { status: 409 })
  // CRD-001 shadow meter. Queued jobs do not record who queued them, so the
  // origin is 'app' with source 'worker' until jobs carry it.
  if (!item.credit_reserved) meterYoutubeSummary({
    userId: item.user_id,
    meetingId,
    origin: 'app',
    source: 'worker',
    ingestionMethod: parsed.data.ingestion_method,
  })
  return NextResponse.json({ success: true, meeting_id: meetingId })
}
