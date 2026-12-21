import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { StudyDeckError, getStudyDeck } from '@/lib/study/studyDeck'
import { backfillMeetingStudyCards } from '@/lib/study/meetingCards'

export const dynamic = 'force-dynamic'

const querySchema = z.object({
  q: z.string().trim().max(200).optional(),
  mode: z.enum(['due', 'all']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(50),
}).strict()

/** STD-002: flashcards from the caller's notes, searched or as the due queue. */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'STUDY_UNAUTHORIZED' }, { status: 401 })

  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'STUDY_QUERY_INVALID', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    const deck = await getStudyDeck({
      db: auth.supabase as any,
      userId: auth.user.id,
      query: parsed.data.q,
      mode: parsed.data.mode,
      limit: parsed.data.limit,
      // STD-009: older meetings get AI cards a few at a time, after this response.
      onMissingMeetingCards: (meetingIds) => backfillMeetingStudyCards({ userId: auth.user.id, meetingIds }),
    })
    return NextResponse.json({ success: true, ...deck })
  } catch (error) {
    console.error('[study.cards.error]', { userId: auth.user.id, error: error instanceof Error ? error.message : String(error) })
    const code = error instanceof StudyDeckError ? error.code : 'STUDY_STORAGE_FAILED'
    return NextResponse.json({ error: 'Could not load your flashcards. Try again in a moment.', code }, { status: 500 })
  }
}
