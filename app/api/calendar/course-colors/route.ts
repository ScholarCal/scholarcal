import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { courseKeyFromTitle } from '@/lib/calendar/eventColors'

/**
 * Pinning a colour to a course.
 *
 * Keyed on the course rather than the event because a class is dozens of rows —
 * recolouring "Chemistry" should be one write, not one per meeting for the whole
 * term. It also has to work for Canvas, Google, and Microsoft courses, whose
 * events are derived at read time and have no row to write a colour onto at all.
 *
 * The preference is the viewer's: it changes how *you* see a course, so it needs
 * no permission on anyone else's calendar and RLS scopes it to you.
 */

export const dynamic = 'force-dynamic'

const courseKeySchema = z.string().trim().min(1).max(200)

// Six digits only, matching the column's CHECK constraint. The web views build
// translucency by appending an alpha suffix, which a 3- or 8-digit value breaks.
const colorSchema = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour like #3b82f6')

const putSchema = z.object({
  course_key: courseKeySchema.optional(),
  /** Convenience for callers that only have an event title to hand. */
  title: z.string().trim().min(1).optional(),
  color: colorSchema,
})

const deleteSchema = z.object({
  course_key: courseKeySchema.optional(),
  title: z.string().trim().min(1).optional(),
})

/** Accept either an explicit key or a title we can infer one from. */
function resolveCourseKey(input: { course_key?: string; title?: string }): string | null {
  if (input.course_key) return input.course_key
  return courseKeyFromTitle(input.title)
}

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const { data, error } = await (supabase as any)
    .from('course_color_preferences')
    .select('course_key, color, updated_at')
    .eq('user_id', user.id)
    .order('course_key', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ courseColors: data ?? [] })
}

export async function PUT(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = putSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const courseKey = resolveCourseKey(parsed.data)
  if (!courseKey) {
    return NextResponse.json(
      { error: 'Could not tell which course this is. Pass course_key explicitly.' },
      { status: 400 },
    )
  }

  const { data, error } = await (supabase as any)
    .from('course_color_preferences')
    .upsert(
      {
        user_id: user.id,
        course_key: courseKey,
        color: parsed.data.color.toLowerCase(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,course_key' },
    )
    .select('course_key, color')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ courseColor: data })
}

/** Removing the pin reverts the course to its derived shade. */
export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json().catch(() => null)
  const parsed = deleteSchema.safeParse(body ?? {})
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const courseKey = resolveCourseKey(parsed.data)
  if (!courseKey) {
    return NextResponse.json(
      { error: 'Could not tell which course this is. Pass course_key explicitly.' },
      { status: 400 },
    )
  }

  const { error } = await (supabase as any)
    .from('course_color_preferences')
    .delete()
    .eq('user_id', user.id)
    .eq('course_key', courseKey)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ success: true, course_key: courseKey })
}
