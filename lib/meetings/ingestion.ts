import { z } from 'zod'
import { MeetingError } from './errors'

const transcriptSegmentSchema = z.object({
  segment_index: z.number().int().min(0),
  started_at_ms: z.number().int().min(0).optional(),
  ended_at_ms: z.number().int().min(0).optional(),
  speaker_label: z.string().min(1).max(120).optional(),
  text: z.string().min(1),
  language_code: z.string().min(2).max(12).optional(),
  confidence: z.number().min(0).max(1).optional(),
})

export const transcriptIngestSchema = z.object({
  meeting_id: z.string().uuid(),
  segments: z.array(transcriptSegmentSchema).min(1),
  completed: z.boolean().default(false),
})

export type TranscriptIngestInput = {
  db: any
  meetingId: string
  userId: string
  segments: Array<z.infer<typeof transcriptSegmentSchema>>
  completed?: boolean
}

export async function ingestTranscriptChunk(input: TranscriptIngestInput): Promise<void> {
  const { db, meetingId, userId, segments, completed = false } = input

  const payload = segments.map((s) => ({
    meeting_id: meetingId,
    user_id: userId,
    ...s,
  }))

  const { error: insertError } = await db
    .from('meeting_transcript_segments')
    .upsert(payload, { onConflict: 'meeting_id,segment_index' })

  if (insertError) {
    await db.from('meeting_sessions').update({ transcript_status: 'failed' }).eq('id', meetingId).eq('user_id', userId)
    throw new MeetingError('SEGMENT_UPSERT_FAILED', insertError.message ?? 'Failed to insert transcript segments')
  }

  await db
    .from('meeting_sessions')
    .update({ transcript_status: completed ? 'ready' : 'processing' })
    .eq('id', meetingId)
    .eq('user_id', userId)
}
