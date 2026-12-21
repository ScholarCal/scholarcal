import { NextResponse } from 'next/server'
import { computeWeightedReport, getStudyStreak, getWeeklyTrend } from '@/lib/study/tracker'
import type { Course, Session } from '@/lib/study/tracker'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const url = new URL(request.url)
  const window = url.searchParams.get('window') ?? '30d'

  // Compute date range
  const now = new Date()
  let fromDate: Date
  switch (window) {
    case '7d':
      fromDate = new Date(now.getTime() - 7 * 86400000)
      break
    case '30d':
      fromDate = new Date(now.getTime() - 30 * 86400000)
      break
    case 'semester':
      fromDate = new Date(now.getTime() - 120 * 86400000)
      break
    default:
      fromDate = new Date(now.getTime() - 30 * 86400000)
  }

  // Fetch courses and sessions in parallel
  const [coursesResult, sessionsResult] = await Promise.all([
    supabase
      .from('study_courses')
      .select('id, name, weight, color, archived')
      .eq('user_id', user.id)
      .eq('archived', false)
      .order('created_at', { ascending: true }),
    supabase
      .from('study_sessions')
      .select('id, course_id, duration_minutes, notes, logged_at, source')
      .eq('user_id', user.id)
      .gte('logged_at', fromDate.toISOString())
      .order('logged_at', { ascending: false }),
  ])

  if (coursesResult.error) return NextResponse.json({ error: coursesResult.error.message }, { status: 500 })
  if (sessionsResult.error) return NextResponse.json({ error: sessionsResult.error.message }, { status: 500 })

  const courses = (coursesResult.data ?? []) as Course[]
  const sessions = (sessionsResult.data ?? []) as Session[]

  const report = computeWeightedReport(courses, sessions)
  const streak = getStudyStreak(sessions)
  const trend = getWeeklyTrend(sessions)

  return NextResponse.json({
    report,
    streak,
    trend,
    window,
  })
}
