import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { isMeetingsV1Enabled } from '@/lib/meetings/featureFlags'
import { ingestTranscriptChunk } from '@/lib/meetings/ingestion'

const transcriptIngestSchema = z.object({
  meeting_id: z.string().uuid(),
  segments: z.array(z.object({
    segment_index: z.number().int().min(0),
    text: z.string().min(1),
    started_at_ms: z.number().int().min(0).optional(),
    ended_at_ms: z.number().int().min(0).optional(),
    speaker_label: z.string().optional(),
    language_code: z.string().optional(),
    confidence: z.number().min(0).max(1).optional(),
  })).min(1),
  completed: z.boolean().default(false),
})

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    if (!isMeetingsV1Enabled()) return NextResponse.json({ error: 'Meetings feature disabled', code: 'MEETINGS_DISABLED' }, { status: 503 })

    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized', code: 'AUTH_REQUIRED' }, { status: 401 })

    const body = await request.json().catch(() => null)
    const parsed = transcriptIngestSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })

    await ingestTranscriptChunk({
      db: supabase as any,
      meetingId: parsed.data.meeting_id,
      userId: user.id,
      segments: parsed.data.segments,
      completed: parsed.data.completed,
    })

    console.info('[meetings.transcript.ingest]', { code: 'MEETING_TRANSCRIPT_INGESTED', meetingId: parsed.data.meeting_id, segments: parsed.data.segments.length })
    return NextResponse.json({ success: true, code: 'MEETING_TRANSCRIPT_INGESTED' })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to ingest transcript'
    console.error('[meetings.transcript.error]', { code: 'MEETING_TRANSCRIPT_FAILED', error: message })
    return NextResponse.json({ error: message, code: 'MEETING_TRANSCRIPT_FAILED' }, { status: 500 })
  }
}
