/**
 * Morning briefing generator — pure function, no DB/LLM.
 */

import type { CalendarEvent, ScheduleIssue } from './scheduleAnalyzer'
import { computeFreeBlocks } from './scheduleAnalyzer'

export type InboxDigest = {
  unreadCount: number
  actionRequiredCount: number
  highPrioritySubjects: string[]
}

export type MorningBriefing = {
  date: string // YYYY-MM-DD
  scheduleOverview: {
    eventCount: number
    totalMeetingHours: number
    firstEvent: { title: string; time: string } | null
    lastEvent: { title: string; time: string } | null
  }
  freeBlocks: { start: string; end: string; durationMinutes: number }[]
  emailDigest: InboxDigest
  issues: ScheduleIssue[]
  suggestions: { type: string; title: string; description: string }[]
  greeting: string
}

type InboxMessage = {
  is_read: boolean
  category: string | null
  priority_score: number | null
  subject: string | null
}

type Suggestion = {
  type: string
  title: string
  description: string | null
}

type BriefingSettings = {
  workingHoursStart?: number // default 9
  workingHoursEnd?: number   // default 17
  timezone?: string          // default UTC
}

function formatTime(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
}

function buildGreeting(eventCount: number, date: string): string {
  const day = new Date(date + 'T12:00:00Z')
  const dayName = day.toLocaleDateString('en-US', { weekday: 'long' })

  if (eventCount === 0) return `Good morning! Your ${dayName} is clear — great day for deep work.`
  if (eventCount <= 2) return `Good morning! Light ${dayName} ahead with ${eventCount} event${eventCount > 1 ? 's' : ''}.`
  if (eventCount <= 5) return `Good morning! Moderately busy ${dayName} with ${eventCount} events.`
  return `Good morning! Packed ${dayName} ahead with ${eventCount} events — pace yourself.`
}

export function generateBriefing(
  events: CalendarEvent[],
  inboxMessages: InboxMessage[],
  suggestions: Suggestion[],
  issues: ScheduleIssue[],
  today: string, // YYYY-MM-DD
  settings?: BriefingSettings
): MorningBriefing {
  const workStart = settings?.workingHoursStart ?? 9
  const workEnd = settings?.workingHoursEnd ?? 17

  // Schedule overview
  const sorted = [...events].sort((a, b) =>
    new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
  )

  const totalMinutes = events.reduce((sum, e) => {
    return sum + (new Date(e.end_time).getTime() - new Date(e.start_time).getTime()) / 60000
  }, 0)

  const scheduleOverview = {
    eventCount: events.length,
    totalMeetingHours: Math.round(totalMinutes / 60 * 10) / 10,
    firstEvent: sorted[0] ? { title: sorted[0].title, time: formatTime(sorted[0].start_time) } : null,
    lastEvent: sorted.length > 0 ? { title: sorted[sorted.length - 1].title, time: formatTime(sorted[sorted.length - 1].start_time) } : null,
  }

  // Free blocks during working hours
  const dayStart = new Date(`${today}T${String(workStart).padStart(2, '0')}:00:00`)
  const dayEnd = new Date(`${today}T${String(workEnd).padStart(2, '0')}:00:00`)
  const freeBlocks = computeFreeBlocks(events, dayStart, dayEnd).map(b => ({
    start: b.start.toISOString(),
    end: b.end.toISOString(),
    durationMinutes: b.durationMinutes,
  }))

  // Email digest
  const unreadMessages = inboxMessages.filter(m => !m.is_read)
  const actionRequired = inboxMessages.filter(m => m.category === 'action_required')
  const highPriority = inboxMessages
    .filter(m => (m.priority_score ?? 0) >= 0.7 && m.subject)
    .slice(0, 5)
    .map(m => m.subject!)

  const emailDigest: InboxDigest = {
    unreadCount: unreadMessages.length,
    actionRequiredCount: actionRequired.length,
    highPrioritySubjects: highPriority,
  }

  // Map suggestions
  const mappedSuggestions = suggestions.map(s => ({
    type: s.type,
    title: s.title,
    description: s.description ?? '',
  }))

  return {
    date: today,
    scheduleOverview,
    freeBlocks,
    emailDigest,
    issues,
    suggestions: mappedSuggestions,
    greeting: buildGreeting(events.length, today),
  }
}
