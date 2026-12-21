/**
 * Study Tracker — pure computation library.
 * Direct port of Homework3_EthanRisden.py logic:
 *   categories with weights → study sessions → weighted score → engagement level.
 */

// ---------- Types ----------

export type Course = {
  id: string
  name: string
  weight: number
  color: string
  archived: boolean
}

export type Session = {
  id: string
  course_id: string
  duration_minutes: number
  notes: string | null
  logged_at: string // ISO timestamp
  source: 'manual' | 'calendar_block' | 'timer'
}

export type CourseStats = {
  courseId: string
  courseName: string
  weight: number
  totalMinutes: number
  sessionCount: number
  averageMinutes: number
  weightedContribution: number
}

export type EngagementLevel = 'High' | 'Medium' | 'Low'

export type WeightedReport = {
  courseStats: CourseStats[]
  totalWeightedScore: number
  engagementLevel: EngagementLevel
  totalMinutes: number
  totalSessions: number
}

export type WeeklyTrendEntry = {
  weekStart: string // ISO date (Monday)
  totalMinutes: number
}

// ---------- Core Functions ----------

/** Compute per-course stats from sessions. */
export function computeCourseStats(
  courses: Course[],
  sessions: Session[],
): CourseStats[] {
  const byCourse = new Map<string, Session[]>()
  for (const s of sessions) {
    const arr = byCourse.get(s.course_id) ?? []
    arr.push(s)
    byCourse.set(s.course_id, arr)
  }

  return courses.map((c) => {
    const courseSessions = byCourse.get(c.id) ?? []
    const totalMinutes = courseSessions.reduce((sum, s) => sum + s.duration_minutes, 0)
    const sessionCount = courseSessions.length
    const averageMinutes = sessionCount > 0 ? totalMinutes / sessionCount : 0
    const weightedContribution = averageMinutes * c.weight

    return {
      courseId: c.id,
      courseName: c.name,
      weight: c.weight,
      totalMinutes,
      sessionCount,
      averageMinutes,
      weightedContribution,
    }
  })
}

/** Compute full weighted report (mirrors Python script output). */
export function computeWeightedReport(
  courses: Course[],
  sessions: Session[],
): WeightedReport {
  const courseStats = computeCourseStats(courses, sessions)
  const totalWeightedScore = courseStats.reduce((sum, s) => sum + s.weightedContribution, 0)
  const totalMinutes = courseStats.reduce((sum, s) => sum + s.totalMinutes, 0)
  const totalSessions = courseStats.reduce((sum, s) => sum + s.sessionCount, 0)

  return {
    courseStats,
    totalWeightedScore,
    engagementLevel: getEngagementLevel(totalWeightedScore),
    totalMinutes,
    totalSessions,
  }
}

/** Map score to engagement level (thresholds: 80 = High, 60 = Medium). */
export function getEngagementLevel(score: number): EngagementLevel {
  if (score >= 80) return 'High'
  if (score >= 60) return 'Medium'
  return 'Low'
}

/** Count consecutive days with at least one session, ending today. */
export function getStudyStreak(sessions: Session[], today?: Date): number {
  if (sessions.length === 0) return 0

  const now = today ?? new Date()
  const todayStr = toDateStr(now)

  // Collect unique study dates
  const studyDates = new Set<string>()
  for (const s of sessions) {
    studyDates.add(toDateStr(new Date(s.logged_at)))
  }

  let streak = 0
  const current = new Date(todayStr + 'T00:00:00Z')

  // Start from today, walk backwards
  while (studyDates.has(toDateStr(current))) {
    streak++
    current.setUTCDate(current.getUTCDate() - 1)
  }

  return streak
}

/** Weekly totals for trend chart. */
export function getWeeklyTrend(sessions: Session[], weeks: number = 8): WeeklyTrendEntry[] {
  const now = new Date()
  const result: WeeklyTrendEntry[] = []

  for (let w = weeks - 1; w >= 0; w--) {
    const weekStart = new Date(now)
    weekStart.setUTCDate(now.getUTCDate() - now.getUTCDay() - w * 7 + 1) // Monday
    weekStart.setUTCHours(0, 0, 0, 0)

    const weekEnd = new Date(weekStart)
    weekEnd.setUTCDate(weekStart.getUTCDate() + 7)

    const totalMinutes = sessions
      .filter((s) => {
        const d = new Date(s.logged_at)
        return d >= weekStart && d < weekEnd
      })
      .reduce((sum, s) => sum + s.duration_minutes, 0)

    result.push({ weekStart: toDateStr(weekStart), totalMinutes })
  }

  return result
}

// ---------- Helpers ----------

function toDateStr(d: Date): string {
  return d.toISOString().slice(0, 10)
}
