import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { importLectureNote, lectureNoteImportSchema } from '@/lib/notes/import'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  weeklyUsageLimitFromError,
  weeklyUsageLimitPayload,
} from '@/lib/billing/weeklyEntitlements'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'NOTE_IMPORT_UNAUTHORIZED' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = lectureNoteImportSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({
      error: 'Validation failed',
      code: 'NOTE_IMPORT_VALIDATION_FAILED',
      details: parsed.error.flatten(),
    }, { status: 400 })
  }

  try {
    const imported = await importLectureNote({
      // Imported lecture containers are deliberately exempt from the recorded-
      // meeting quota and count only as a new note. The database recognizes that
      // narrow exemption only for service-role writes; every user-controlled
      // meeting insert is quota checked regardless of its supplied status.
      db: createAdminClient() as any,
      userId: auth.user.id,
      input: parsed.data,
    })

    return NextResponse.json({
      success: true,
      code: imported.deduplicated ? 'NOTE_IMPORT_ALREADY_EXISTS' : 'NOTE_IMPORT_OK',
      note_id: imported.noteId,
      meeting_id: imported.meetingId,
      transcript_segments: imported.segmentCount,
      deduplicated: imported.deduplicated,
    }, { status: imported.deduplicated ? 200 : 201 })
  } catch (error) {
    const usageLimit = weeklyUsageLimitFromError(error)
    if (usageLimit) {
      return NextResponse.json(weeklyUsageLimitPayload(usageLimit), { status: 429 })
    }
    const message = error instanceof Error ? error.message : 'Failed to import lecture note'
    console.error('[notes.import.error]', { code: 'NOTE_IMPORT_FAILED', error: message, userId: auth.user.id })
    return NextResponse.json({ error: 'Failed to import lecture note', code: 'NOTE_IMPORT_FAILED' }, { status: 500 })
  }
}
