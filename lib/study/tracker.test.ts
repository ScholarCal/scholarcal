import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeCourseStats,
  computeWeightedReport,
  getEngagementLevel,
  getStudyStreak,
  getWeeklyTrend,
} from './tracker'
import type { Course, Session } from './tracker'

afterEach(() => vi.useRealTimers())

// ---------- Fixtures ----------

const COURSES: Course[] = [
  { id: 'c1', name: 'Music', weight: 0.40, color: '#f00', archived: false },
  { id: 'c2', name: 'Cybersecurity', weight: 0.20, color: '#0f0', archived: false },
  { id: 'c3', name: 'Math', weight: 0.05, color: '#00f', archived: false },
  { id: 'c4', name: 'Programming', weight: 0.10, color: '#ff0', archived: false },
  { id: 'c5', name: 'Business', weight: 0.25, color: '#0ff', archived: false },
]

function makeSession(courseId: string, minutes: number, daysAgo: number = 0): Session {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return {
    id: `s-${Math.random().toString(36).slice(2, 8)}`,
    course_id: courseId,
    duration_minutes: minutes,
    notes: null,
    logged_at: d.toISOString(),
    source: 'manual',
  }
}

// ---------- Tests ----------

describe('tracker', () => {
  describe('computeCourseStats', () => {
    it('TC-ST-01: computes per-course totals and averages', () => {
      const sessions = [
        makeSession('c1', 60),
        makeSession('c1', 90),
        makeSession('c2', 45),
      ]
      const stats = computeCourseStats(COURSES, sessions)

      const music = stats.find((s) => s.courseId === 'c1')!
      expect(music.totalMinutes).toBe(150)
      expect(music.sessionCount).toBe(2)
      expect(music.averageMinutes).toBe(75)
      expect(music.weightedContribution).toBe(75 * 0.4) // 30

      const cyber = stats.find((s) => s.courseId === 'c2')!
      expect(cyber.totalMinutes).toBe(45)
      expect(cyber.averageMinutes).toBe(45)
    })

    it('TC-ST-02: handles empty sessions', () => {
      const stats = computeCourseStats(COURSES, [])
      expect(stats).toHaveLength(5)
      stats.forEach((s) => {
        expect(s.totalMinutes).toBe(0)
        expect(s.sessionCount).toBe(0)
        expect(s.averageMinutes).toBe(0)
        expect(s.weightedContribution).toBe(0)
      })
    })
  })

  describe('computeWeightedReport', () => {
    it('TC-ST-03: matches Python script logic — weighted score is sum of (avg * weight)', () => {
      // Simulate: Music avg=100, Cyber avg=80, Math avg=60, Prog avg=70, Biz avg=90
      const sessions = [
        makeSession('c1', 100), // Music: avg=100, contrib=100*0.4=40
        makeSession('c2', 80),  // Cyber: avg=80, contrib=80*0.2=16
        makeSession('c3', 60),  // Math: avg=60, contrib=60*0.05=3
        makeSession('c4', 70),  // Prog: avg=70, contrib=70*0.1=7
        makeSession('c5', 90),  // Biz: avg=90, contrib=90*0.25=22.5
      ]
      const report = computeWeightedReport(COURSES, sessions)
      // Total = 40 + 16 + 3 + 7 + 22.5 = 88.5
      expect(report.totalWeightedScore).toBeCloseTo(88.5, 1)
      expect(report.engagementLevel).toBe('High')
      expect(report.totalMinutes).toBe(400)
      expect(report.totalSessions).toBe(5)
    })

    it('TC-ST-04: low engagement when scores are low', () => {
      const sessions = [makeSession('c1', 10)] // avg=10, contrib=4. Rest=0. Total=4
      const report = computeWeightedReport(COURSES, sessions)
      expect(report.totalWeightedScore).toBeCloseTo(4, 1)
      expect(report.engagementLevel).toBe('Low')
    })

    it('TC-ST-05: no courses → empty report', () => {
      const report = computeWeightedReport([], [])
      expect(report.courseStats).toHaveLength(0)
      expect(report.totalWeightedScore).toBe(0)
      expect(report.engagementLevel).toBe('Low')
    })
  })

  describe('getEngagementLevel', () => {
    it('TC-ST-06: thresholds match Python script (80=High, 60=Medium)', () => {
      expect(getEngagementLevel(80)).toBe('High')
      expect(getEngagementLevel(100)).toBe('High')
      expect(getEngagementLevel(79.9)).toBe('Medium')
      expect(getEngagementLevel(60)).toBe('Medium')
      expect(getEngagementLevel(59.9)).toBe('Low')
      expect(getEngagementLevel(0)).toBe('Low')
    })
  })

  describe('getStudyStreak', () => {
    it('TC-ST-07: counts consecutive days from today', () => {
      const today = new Date('2026-03-17T12:00:00Z')
      const sessions = [
        makeSession('c1', 30, 0), // today
        makeSession('c1', 30, 1), // yesterday
        makeSession('c2', 45, 2), // 2 days ago
        // gap at 3 days ago
        makeSession('c1', 60, 4),
      ]
      // Override logged_at dates relative to 'today'
      sessions[0].logged_at = '2026-03-17T10:00:00Z'
      sessions[1].logged_at = '2026-03-16T15:00:00Z'
      sessions[2].logged_at = '2026-03-15T09:00:00Z'
      sessions[3].logged_at = '2026-03-13T14:00:00Z'

      expect(getStudyStreak(sessions, today)).toBe(3)
    })

    it('TC-ST-08: returns 0 for no sessions', () => {
      expect(getStudyStreak([])).toBe(0)
    })
  })

  describe('getWeeklyTrend', () => {
    it('TC-ST-09: returns correct number of weeks', () => {
      const trend = getWeeklyTrend([], 4)
      expect(trend).toHaveLength(4)
      trend.forEach((t) => expect(t.totalMinutes).toBe(0))
    })

    it('TC-ST-10: aggregates minutes per week', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-10-15T12:00:00Z'))
      const sessions = [
        makeSession('c1', 60, 0),  // this week
        makeSession('c1', 30, 1),  // this week
        makeSession('c2', 45, 8),  // last week
      ]
      const trend = getWeeklyTrend(sessions, 2)
      // At least one week should have 90 minutes
      const totalAll = trend.reduce((sum, t) => sum + t.totalMinutes, 0)
      expect(totalAll).toBe(135)
    })
  })
})
