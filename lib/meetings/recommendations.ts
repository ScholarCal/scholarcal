import { callOpenAI } from './openai'

export type MeetingRecommendation = {
  item_type: 'questions' | 'search_queries' | 'next_actions'
  text: string
  confidence: number
  rank: number
}

const RECOMMENDATIONS_SYSTEM_PROMPT = `You are a meeting analyst. Given a meeting transcript, extract recommendations as a JSON array. Each element must have:
- "item_type": one of "questions", "search_queries", or "next_actions"
- "text": the recommendation text
- "confidence": a number between 0 and 1 indicating confidence
- "rank": integer rank starting at 0

Categories:
- "questions": open questions that need follow-up
- "search_queries": topics that need research
- "next_actions": concrete next steps or commitments

Respond ONLY with a valid JSON array, no markdown fences or extra text.`

export function extractRecommendationsRegex(transcript: string, maxItems = 8): MeetingRecommendation[] {
  const lines = transcript.split('\n').map((x) => x.trim()).filter(Boolean)
  const items: MeetingRecommendation[] = []

  lines.forEach((line) => {
    const lower = line.toLowerCase()
    if (line.includes('?')) items.push({ item_type: 'questions', text: line, confidence: 0.7, rank: items.length })
    if (lower.includes('research') || lower.includes('search')) items.push({ item_type: 'search_queries', text: line, confidence: 0.68, rank: items.length })
    if (lower.includes('next action:') || lower.includes('will ') || lower.includes('todo')) items.push({ item_type: 'next_actions', text: line, confidence: 0.72, rank: items.length })
  })

  return items.slice(0, maxItems)
}

const VALID_ITEM_TYPES = new Set(['questions', 'search_queries', 'next_actions'])

export async function extractRecommendations(transcript: string, maxItems = 8): Promise<MeetingRecommendation[]> {
  const raw = await callOpenAI(RECOMMENDATIONS_SYSTEM_PROMPT, transcript, { transcriptTask: { sharedTranscriptPrefix: true } })
  if (raw) {
    try {
      const parsed = JSON.parse(raw)
      if (
        Array.isArray(parsed) &&
        parsed.every(
          (r: any) =>
            VALID_ITEM_TYPES.has(r.item_type) &&
            typeof r.text === 'string' &&
            typeof r.confidence === 'number' &&
            typeof r.rank === 'number',
        )
      ) {
        return (parsed as MeetingRecommendation[]).slice(0, maxItems)
      }
    } catch {
      // JSON parse failed — fall through to regex
    }
  }
  return extractRecommendationsRegex(transcript, maxItems)
}

export async function processMeetingRecommendations({ db, meetingId, userId }: { db: any; meetingId: string; userId: string }) {
  const { data: meeting } = await db.from('meeting_sessions').select('id').eq('id', meetingId).eq('user_id', userId).maybeSingle()
  if (!meeting) throw new Error('Meeting not found')

  const { data: segments, error: segError } = await db
    .from('meeting_transcript_segments')
    .select('text')
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .order('segment_index', { ascending: true })

  if (segError) throw new Error(segError.message)

  const transcript = (segments ?? []).map((s: any) => String(s.text ?? '')).filter(Boolean).join('\n')

  if (!transcript.trim()) {
    console.warn('[recommendations] No transcript segments found — marking recommendations as failed', { meetingId })
    await db.from('meeting_sessions').update({ recommendations_status: 'failed' }).eq('id', meetingId).eq('user_id', userId)
    return
  }

  const recs = await extractRecommendations(transcript)

  await db.from('meeting_recommendations').delete().eq('meeting_id', meetingId).eq('user_id', userId)
  const { error } = await db.from('meeting_recommendations').insert(recs.map((r) => ({ ...r, meeting_id: meetingId, user_id: userId })))

  if (error) {
    await db.from('meeting_sessions').update({ recommendations_status: 'failed' }).eq('id', meetingId).eq('user_id', userId)
    throw new Error(error.message)
  }

  await db.from('meeting_sessions').update({ recommendations_status: 'ready' }).eq('id', meetingId).eq('user_id', userId)
}
