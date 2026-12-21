import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'

const createSessionSchema = z.object({
  course_id: z.string().uuid(),
  duration_minutes: z.number().positive(),
  notes: z.string().max(500).nullable().optional(),
  logged_at: z.string().datetime().optional(),
  source: z.enum(['manual', 'calendar_block', 'timer']).default('manual'),
  event_id: z.string().uuid().nullable().optional(),
})

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const url = new URL(request.url)
  const rawCourseId = url.searchParams.get('course_id')
  const rawFrom = url.searchParams.get('from')
  const rawTo = url.searchParams.get('to')
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '100', 10), 500)

  // Validate query params
  const courseId = rawCourseId && z.string().uuid().safeParse(rawCourseId).success ? rawCourseId : null
  const from = rawFrom && z.string().datetime().safeParse(rawFrom).success ? rawFrom : null
  const to = rawTo && z.string().datetime().safeParse(rawTo).success ? rawTo : null

  let query = supabase
    .from('study_sessions')
    .select('*, study_courses(name, color)')
    .eq('user_id', user.id)
    .order('logged_at', { ascending: false })
    .limit(limit)

  if (courseId) query = query.eq('course_id', courseId)
  if (from) query = query.gte('logged_at', from)
  if (to) query = query.lte('logged_at', to)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ sessions: data })
}

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const body = await request.json()
  const parsed = createSessionSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })

  // Verify course belongs to user
  const { data: course } = await supabase
    .from('study_courses')
    .select('id')
    .eq('id', parsed.data.course_id)
    .eq('user_id', user.id)
    .single()

  if (!course) return NextResponse.json({ error: 'Course not found' }, { status: 404 })

  const { data, error } = await supabase
    .from('study_sessions')
    .insert({
      user_id: user.id,
      ...parsed.data,
      logged_at: parsed.data.logged_at ?? new Date().toISOString(),
    })
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ session: data }, { status: 201 })
}
