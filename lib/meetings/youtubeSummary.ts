import { assertAiAllowed } from '@/lib/privacy/aiConsent'
import { processMeetingSummary } from './summary'

export async function createMeetingFromTranscript({
  db,
  userId,
  title,
  sourceMeta,
  transcript,
}: {
  db: any
  userId: string
  title: string
  sourceMeta: Record<string, unknown>
  transcript: string
}): Promise<{ meetingId: string; segmentCount: number }> {
  // A queued video can finish after the owner turned AI off (SEC-018).
  await assertAiAllowed(userId)

  const { data: meeting, error: meetingError } = await db
    .from('meeting_sessions')
    .insert({
      user_id: userId,
      title,
      source: 'api',
      status: 'completed',
      transcript_status: 'ready',
      summary_status: 'processing',
      recommendations_status: 'pending',
      metadata: sourceMeta,
    })
    .select('id')
    .single()

  if (meetingError || !meeting?.id) {
    throw new Error(meetingError?.message ?? 'Failed to create meeting session')
  }

  const chunks = transcript
    .split(/(?<=[.!?])\s+/)
    .map((x: string) => x.trim())
    .filter(Boolean)
    .slice(0, 400)

  const payload = chunks.map((text: string, i: number) => ({
    meeting_id: meeting.id,
    user_id: userId,
    segment_index: i,
    text,
    language_code: 'en',
    confidence: 0.8,
  }))

  const { error: segmentError } = await db
    .from('meeting_transcript_segments')
    .upsert(payload, { onConflict: 'meeting_id,segment_index' })

  if (segmentError) {
    await db.from('meeting_sessions').update({ summary_status: 'failed' }).eq('id', meeting.id).eq('user_id', userId)
    throw new Error(segmentError.message)
  }

  await processMeetingSummary({ db, meetingId: meeting.id, userId, style: 'briefing' })
  return { meetingId: meeting.id, segmentCount: payload.length }
}
