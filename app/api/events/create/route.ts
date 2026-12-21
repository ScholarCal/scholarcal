import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { commitEvent } from '@/lib/scheduling/commitEvent'
import { autoPlanStudyBlocksForCalendarEvent, STUDY_TRIGGER_KEYWORDS } from '@/lib/planning/studyTriggers'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  title: z.string().min(1),
  start_time: z.string().datetime(),
  end_time: z.string().datetime(),
  description: z.string().optional(),
  location: z.string().optional(),
})

export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    let rawBody: unknown
    try {
      rawBody = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    const parsed = bodySchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const { title, start_time, end_time, description, location } = parsed.data

    const result = await commitEvent(supabase, {
      userId: user.id,
      title,
      start_time,
      end_time,
      description: description ?? null,
      location: location ?? null,
      source: 'manual',
    })

    if (!result.success && result.conflict) {
      return NextResponse.json({ error: 'Conflict', conflict: true }, { status: 409 })
    }

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 500 })
    }

    if (STUDY_TRIGGER_KEYWORDS.test(title)) {
      await autoPlanStudyBlocksForCalendarEvent({
        db: supabase,
        userId: user.id,
        eventId: result.eventId,
        title,
        description: description ?? null,
        startTime: start_time,
      }).catch((error) => {
        console.error('[events.create.autoPlan.error]', {
          eventId: result.eventId,
          userId: user.id,
          error: error instanceof Error ? error.message : 'Unknown error',
        })
      })
    }

    return NextResponse.json(
      { eventId: result.eventId, title, start_time, end_time },
      { status: 201 }
    )
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unexpected error'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
