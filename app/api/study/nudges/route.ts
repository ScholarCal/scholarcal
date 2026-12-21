import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { MAX_NUDGE_SLOTS, SLOT_PATTERN, slotsAreSpaced } from '@/lib/study/nudgePlanner'
import { getNudgePreferences, saveNudgePreferences } from '@/lib/study/studyDeck'

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  slots: z.array(z.string().regex(SLOT_PATTERN, 'Use HH:MM (24-hour) times')).min(1).max(MAX_NUDGE_SLOTS)
    .refine(slotsAreSpaced, 'Space reminder times at least an hour apart').optional(),
}).strict().refine((value) => value.enabled !== undefined || value.slots !== undefined, 'Nothing to update')

/** STD-004: study reminder settings (on/off and local times). */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'STUDY_UNAUTHORIZED' }, { status: 401 })
  try {
    const preferences = await getNudgePreferences(auth.supabase as any, auth.user.id)
    return NextResponse.json({ success: true, preferences })
  } catch (error) {
    console.error('[study.nudges.get.error]', { userId: auth.user.id, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not load study reminder settings.', code: 'STUDY_STORAGE_FAILED' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized', code: 'STUDY_UNAUTHORIZED' }, { status: 401 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Send enabled (true/false) and/or 1-4 slots as HH:MM, at least an hour apart.', code: 'STUDY_NUDGES_INVALID', details: parsed.error.flatten() }, { status: 400 })
  }
  try {
    const preferences = await saveNudgePreferences(auth.supabase as any, auth.user.id, parsed.data)
    return NextResponse.json({ success: true, preferences })
  } catch (error) {
    console.error('[study.nudges.patch.error]', { userId: auth.user.id, error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not save study reminder settings.', code: 'STUDY_STORAGE_FAILED' }, { status: 500 })
  }
}
