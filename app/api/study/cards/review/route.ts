import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { REVIEW_GRADES } from '@/lib/study/spacedRepetition'
import { StudyDeckError, recordReview } from '@/lib/study/studyDeck'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  card_key: z.string().trim().min(3).max(200),
  note_id: z.string().uuid(),
  grade: z.enum(REVIEW_GRADES),
}).strict()

/** STD-003: grade a card and schedule its next review. */
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'STUDY_UNAUTHORIZED' }, { status: 401 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Send card_key, note_id and a grade of again, hard, good or easy.', code: 'STUDY_REVIEW_INVALID', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    const review = await recordReview({
      db: auth.supabase as any,
      userId: auth.user.id,
      noteId: parsed.data.note_id,
      cardKey: parsed.data.card_key,
      grade: parsed.data.grade,
    })
    return NextResponse.json({ success: true, review })
  } catch (error) {
    if (error instanceof StudyDeckError && error.code === 'STUDY_NOTE_NOT_FOUND') {
      return NextResponse.json({ error: 'That note no longer exists.', code: error.code }, { status: 404 })
    }
    if (error instanceof StudyDeckError && error.code === 'STUDY_CARD_INVALID') {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
    }
    console.error('[study.review.error]', { userId: auth.user.id, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not save that review. Try again.', code: 'STUDY_STORAGE_FAILED' }, { status: 500 })
  }
}
