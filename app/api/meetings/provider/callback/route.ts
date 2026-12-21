import { NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { z } from 'zod'
import { isMeetingsV1Enabled } from '@/lib/meetings/featureFlags'
import { createAdminClient } from '@/lib/supabase/admin'
import { ingestTranscriptChunk } from '@/lib/meetings/ingestion'
import { processMeetingArtifacts } from '@/lib/meetings/process'

const transcriptSegmentSchema = z.object({
  segment_index: z.number().int().min(0).optional(),
  started_at_ms: z.number().int().min(0).optional(),
  ended_at_ms: z.number().int().min(0).optional(),
  speaker_label: z.string().min(1).max(120).optional(),
  text: z.string().min(1),
  language_code: z.string().min(2).max(12).optional(),
  confidence: z.number().min(0).max(1).optional(),
})

const callbackSchema = z.object({
  meeting_id: z.string().uuid().optional(),
  external_session_id: z.string().min(1).optional(),
  event: z.enum(['transcript.ready', 'summary.ready', 'recommendations.ready', 'meeting.failed']).optional(),
  transcript: z.object({
    completed: z.boolean().default(false),
    text: z.string().min(1).optional(),
    segments: z.array(transcriptSegmentSchema).optional().default([]),
  }).optional(),
  generate_summary: z.boolean().optional(),
  generate_recommendations: z.boolean().optional(),
  extract_action_items: z.boolean().optional(),
  style: z.enum(['briefing', 'detailed', 'bullet']).optional(),
}).refine((value) => Boolean(value.meeting_id || value.external_session_id), {
  message: 'meeting_id or external_session_id is required',
})

export const dynamic = 'force-dynamic'

function splitTranscriptText(text: string) {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function buildTranscriptSegments(input: z.infer<typeof callbackSchema>): Array<z.infer<typeof transcriptSegmentSchema>> {
  const explicitSegments = input.transcript?.segments ?? []
  if (explicitSegments.length > 0) {
    return explicitSegments.map((segment, index) => ({
      ...segment,
      segment_index: segment.segment_index ?? index,
    }))
  }

  const transcriptText = input.transcript?.text
  if (!transcriptText) return []

  return splitTranscriptText(transcriptText).map((line, index) => ({
    segment_index: index,
    text: line,
  }))
}

function getEventFromPayload(input: z.infer<typeof callbackSchema>, hasTranscriptSegments: boolean): string | null {
  if (input.event) return input.event
  if (hasTranscriptSegments && input.transcript?.completed) return 'transcript.ready'
  return null
}

async function resolveMeeting(db: any, payload: z.infer<typeof callbackSchema>) {
  if (payload.meeting_id) {
    const { data } = await db
      .from('meeting_sessions')
      .select('id,user_id,metadata,status,transcript_status,summary_status,recommendations_status')
      .eq('id', payload.meeting_id)
      .maybeSingle()

    return data ?? null
  }

  if (!payload.external_session_id) return null

  const { data } = await db
    .from('meeting_sessions')
    .select('id,user_id,metadata,status,transcript_status,summary_status,recommendations_status')
    .contains('metadata', { external_session_id: payload.external_session_id })
    .maybeSingle()

  return data ?? null
}

function verifySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false
  const computed = createHmac('sha256', secret).update(rawBody).digest('hex')
  const given = signature.replace(/^sha256=/, '')
  if (computed.length !== given.length) return false
  return timingSafeEqual(Buffer.from(computed), Buffer.from(given))
}

export async function POST(request: Request) {
  try {
    if (!isMeetingsV1Enabled()) {
      return NextResponse.json({ error: 'Meetings feature disabled', code: 'MEETINGS_DISABLED' }, { status: 503 })
    }

    const rawBody = await request.text()
    const webhookSecret = process.env.MEETINGS_WEBHOOK_SECRET
    if (webhookSecret) {
      const signature = request.headers.get('x-meetings-signature')
      if (!verifySignature(rawBody, signature, webhookSecret)) {
        return NextResponse.json({ error: 'Invalid signature', code: 'INVALID_SIGNATURE' }, { status: 401 })
      }
    }

    const parsed = callbackSchema.safeParse(JSON.parse(rawBody || '{}'))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Validation failed', code: 'VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
    }

    const db = createAdminClient() as any
    const meeting = await resolveMeeting(db, parsed.data)
    if (!meeting) {
      return NextResponse.json({ error: 'Meeting not found', code: 'MEETING_NOT_FOUND' }, { status: 404 })
    }

    const transcriptSegments = buildTranscriptSegments(parsed.data)
    const event = getEventFromPayload(parsed.data, transcriptSegments.length > 0)

    if (transcriptSegments.length > 0) {
      await ingestTranscriptChunk({
        db,
        meetingId: meeting.id,
        userId: meeting.user_id,
        segments: transcriptSegments,
        completed: parsed.data.transcript?.completed ?? false,
      })
    }

    if (event && parsed.data.external_session_id) {
      await db
        .from('meeting_provider_bridge_status')
        .upsert({
          external_session_id: parsed.data.external_session_id,
          user_id: meeting.user_id,
          event,
          payload: parsed.data,
        }, { onConflict: 'external_session_id,user_id' })
    }

    const updates: Record<string, unknown> = {}
    if (event === 'summary.ready') updates.summary_status = 'ready'
    if (event === 'recommendations.ready') updates.recommendations_status = 'ready'
    if (event === 'meeting.failed') {
      updates.status = 'failed'
      updates.transcript_status = 'failed'
      updates.summary_status = 'failed'
      updates.recommendations_status = 'failed'
    }

    if (Object.keys(updates).length > 0) {
      await db.from('meeting_sessions').update(updates).eq('id', meeting.id).eq('user_id', meeting.user_id)
    }

    const shouldProcessTranscript =
      event === 'transcript.ready' ||
      (transcriptSegments.length > 0 && (parsed.data.transcript?.completed ?? false))

    if (shouldProcessTranscript && event !== 'meeting.failed') {
      const processingOptions = {
        ...(meeting.metadata?.processing_options ?? {}),
        generate_summary: parsed.data.generate_summary ?? meeting.metadata?.processing_options?.generate_summary ?? true,
        generate_recommendations: parsed.data.generate_recommendations ?? meeting.metadata?.processing_options?.generate_recommendations ?? true,
        extract_action_items: parsed.data.extract_action_items ?? meeting.metadata?.processing_options?.extract_action_items ?? true,
        style: parsed.data.style ?? meeting.metadata?.processing_options?.style ?? 'briefing',
      }

      await processMeetingArtifacts({
        db,
        meetingId: meeting.id,
        userId: meeting.user_id,
        options: processingOptions,
      })
    }

    console.info('[meetings.provider.callback]', { code: 'MEETING_PROVIDER_CALLBACK_APPLIED', meetingId: meeting.id, event })

    return NextResponse.json({ success: true, code: 'MEETING_PROVIDER_CALLBACK_APPLIED' })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to process callback'
    console.error('[meetings.provider.callback.error]', { code: 'MEETING_PROVIDER_CALLBACK_FAILED', error: message })
    return NextResponse.json({ error: message, code: 'MEETING_PROVIDER_CALLBACK_FAILED' }, { status: 500 })
  }
}
