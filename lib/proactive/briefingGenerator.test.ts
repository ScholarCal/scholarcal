import { describe, expect, it } from 'vitest'
import { generateBriefing } from './briefingGenerator'
import type { CalendarEvent, ScheduleIssue } from './scheduleAnalyzer'

// ── Helpers ──────────────────────────────────────────────────────────

function makeEvent(id: string, title: string, start: string, end: string): CalendarEvent {
  return { id, title, start_time: start, end_time: end }
}

// Fixed date: 2026-03-10 (Tuesday)
const TODAY = '2026-03-10'
const NO_INBOX: { is_read: boolean; category: string | null; priority_score: number | null; subject: string | null }[] = []
const NO_SUGGESTIONS: { type: string; title: string; description: string | null }[] = []
const NO_ISSUES: ScheduleIssue[] = []

describe('generateBriefing', () => {
  it('TC-BG-01: empty day produces clear-day greeting', () => {
    const briefing = generateBriefing([], NO_INBOX, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    expect(briefing.greeting).toContain('clear')
    expect(briefing.greeting).toContain('Tuesday')
    expect(briefing.scheduleOverview.eventCount).toBe(0)
    expect(briefing.scheduleOverview.firstEvent).toBeNull()
    expect(briefing.scheduleOverview.lastEvent).toBeNull()
  })

  it('TC-BG-02: busy day (6 events) produces packed greeting', () => {
    const events = Array.from({ length: 6 }, (_, i) =>
      makeEvent(`e${i}`, `Event ${i}`, `${TODAY}T${String(9 + i).padStart(2, '0')}:00:00`, `${TODAY}T${String(9 + i).padStart(2, '0')}:45:00`)
    )
    const briefing = generateBriefing(events, NO_INBOX, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    expect(briefing.greeting).toContain('Packed')
    expect(briefing.scheduleOverview.eventCount).toBe(6)
  })

  it('TC-BG-03: light day (2 events) produces light greeting', () => {
    const events = [
      makeEvent('a', 'A', `${TODAY}T10:00:00`, `${TODAY}T11:00:00`),
      makeEvent('b', 'B', `${TODAY}T14:00:00`, `${TODAY}T15:00:00`),
    ]
    const briefing = generateBriefing(events, NO_INBOX, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    expect(briefing.greeting).toContain('Light')
    expect(briefing.greeting).toContain('2 events')
  })

  it('TC-BG-04: moderate day (4 events) produces moderate greeting', () => {
    const events = Array.from({ length: 4 }, (_, i) =>
      makeEvent(`e${i}`, `Event ${i}`, `${TODAY}T${String(9 + i * 2).padStart(2, '0')}:00:00`, `${TODAY}T${String(9 + i * 2).padStart(2, '0')}:45:00`)
    )
    const briefing = generateBriefing(events, NO_INBOX, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    expect(briefing.greeting).toContain('Moderately busy')
  })

  it('TC-BG-05: email digest counts unread and action items correctly', () => {
    const inbox = [
      { is_read: false, category: 'action_required', priority_score: 0.9, subject: 'Urgent task' },
      { is_read: false, category: null, priority_score: 0.3, subject: 'Newsletter' },
      { is_read: true, category: 'action_required', priority_score: 0.8, subject: 'Review PR' },
      { is_read: true, category: null, priority_score: 0.1, subject: 'Spam' },
    ]
    const briefing = generateBriefing([], inbox, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    expect(briefing.emailDigest.unreadCount).toBe(2)
    expect(briefing.emailDigest.actionRequiredCount).toBe(2) // both action_required, read or not
    expect(briefing.emailDigest.highPrioritySubjects).toEqual(['Urgent task', 'Review PR'])
  })

  it('TC-BG-06: free blocks computed within working hours', () => {
    const events = [
      makeEvent('a', 'A', `${TODAY}T10:00:00`, `${TODAY}T11:00:00`),
      makeEvent('b', 'B', `${TODAY}T14:00:00`, `${TODAY}T15:00:00`),
    ]
    const briefing = generateBriefing(events, NO_INBOX, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    // Default working hours 9-17
    // Free: 9-10 (60m), 11-14 (180m), 15-17 (120m)
    expect(briefing.freeBlocks).toHaveLength(3)
    expect(briefing.freeBlocks[0].durationMinutes).toBe(60)
    expect(briefing.freeBlocks[1].durationMinutes).toBe(180)
    expect(briefing.freeBlocks[2].durationMinutes).toBe(120)
  })

  it('TC-BG-07: handles missing inbox data gracefully', () => {
    const briefing = generateBriefing([], [], NO_SUGGESTIONS, NO_ISSUES, TODAY)
    expect(briefing.emailDigest.unreadCount).toBe(0)
    expect(briefing.emailDigest.actionRequiredCount).toBe(0)
    expect(briefing.emailDigest.highPrioritySubjects).toEqual([])
  })

  it('TC-BG-08: handles empty suggestions gracefully', () => {
    const briefing = generateBriefing([], NO_INBOX, [], NO_ISSUES, TODAY)
    expect(briefing.suggestions).toEqual([])
  })

  it('TC-BG-09: issues passed through to briefing', () => {
    const issues: ScheduleIssue[] = [{
      type: 'conflict',
      severity: 'critical',
      title: 'Conflict',
      description: 'Two events overlap',
      affectedEventIds: ['a', 'b'],
    }]
    const briefing = generateBriefing([], NO_INBOX, NO_SUGGESTIONS, issues, TODAY)
    expect(briefing.issues).toHaveLength(1)
    expect(briefing.issues[0].type).toBe('conflict')
  })

  it('TC-BG-10: totalMeetingHours calculated correctly', () => {
    const events = [
      makeEvent('a', 'A', `${TODAY}T09:00:00`, `${TODAY}T10:30:00`),
      makeEvent('b', 'B', `${TODAY}T11:00:00`, `${TODAY}T12:00:00`),
    ]
    const briefing = generateBriefing(events, NO_INBOX, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    // 1.5h + 1h = 2.5h
    expect(briefing.scheduleOverview.totalMeetingHours).toBe(2.5)
  })

  it('TC-BG-11: firstEvent and lastEvent populated correctly', () => {
    const events = [
      makeEvent('b', 'Afternoon', `${TODAY}T14:00:00`, `${TODAY}T15:00:00`),
      makeEvent('a', 'Morning', `${TODAY}T09:00:00`, `${TODAY}T10:00:00`),
    ]
    const briefing = generateBriefing(events, NO_INBOX, NO_SUGGESTIONS, NO_ISSUES, TODAY)
    expect(briefing.scheduleOverview.firstEvent?.title).toBe('Morning')
    expect(briefing.scheduleOverview.lastEvent?.title).toBe('Afternoon')
  })
})
