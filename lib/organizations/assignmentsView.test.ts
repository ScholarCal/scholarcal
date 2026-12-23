import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assignedToMeRows,
  assigneeNextStatuses,
  assignmentStatusLabel,
  safeWorkLinks,
  shouldShowAssignmentsPanel,
  workStatusLabel,
  type AssignedToMeItem,
} from './assignmentsView'

const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('ORG-011 assignment UI helpers', () => {
  it('TC-ORG-011-27: labels statuses and work states in plain words', () => {
    expect(assignmentStatusLabel('waiting')).toBe('Waiting on work')
    expect(assignmentStatusLabel('ready')).toBe('Ready')
    expect(workStatusLabel('in_progress')).toBe('In progress')
    expect(assigneeNextStatuses('ready')).toEqual(['in_progress', 'done', 'declined'])
    expect(assigneeNextStatuses('in_progress')).toEqual(['done'])
    expect(assigneeNextStatuses('declined')).toEqual([])
  })

  it('TC-ORG-011-28: only http(s) work links become clickable anchors', () => {
    expect(safeWorkLinks([
      { url: 'https://github.com/o/r/pull/12' },
      { url: 'javascript:alert(1)' },
      { url: 'https://user:pw@example.com/x' },
      { url: 'http://example.com/report', label: 'Report' },
      { url: 'nope' },
    ])).toEqual([
      { href: 'https://github.com/o/r/pull/12', text: 'github.com/o/r/pull/12' },
      { href: 'http://example.com/report', text: 'Report' },
    ])
  })

  it('TC-ORG-011-29: the panel hides for non-organization events without work', () => {
    expect(shouldShowAssignmentsPanel(null)).toBe(false)
    expect(shouldShowAssignmentsPanel({ organization_id: null, can_assign: false, work: null, assignments: [] })).toBe(false)
    expect(shouldShowAssignmentsPanel({ organization_id: 'org', can_assign: false, work: null, assignments: [] })).toBe(true)
    expect(shouldShowAssignmentsPanel({ organization_id: null, can_assign: false, work: { status: 'done', summary: null, links: [] }, assignments: [] })).toBe(true)
  })

  it('TC-ORG-011-30: "Assigned to me" rows keep open items, cap the list and open the event', () => {
    const item = (id: string, status: string, start: string): AssignedToMeItem => ({
      id, status, role: 'reviewer', instructions: null, assignee_name: 'You', event_id: `e-${id}`,
      event: { id: `e-${id}`, title: `Event ${id}`, start_time: start, end_time: start },
    })
    const rows = assignedToMeRows([
      item('1', 'ready', '2026-12-23T20:00:00.000Z'),
      item('2', 'done', '2026-12-23T21:00:00.000Z'),
      item('3', 'waiting', '2026-12-24T15:00:00.000Z'),
      item('4', 'pending', '2026-12-25T15:00:00.000Z'),
    ], 2, 'America/New_York')
    expect(rows).toEqual([
      { id: '1', title: 'Event 1', meta: 'Ready · Dec 23, 3:00 PM', href: '/dashboard?event=e-1' },
      { id: '3', title: 'Event 3', meta: 'Waiting on work · Dec 24, 10:00 AM', href: '/dashboard?event=e-3' },
    ])
  })

  it('TC-ORG-011-31: the event detail shows assignees for shared-calendar events and the bell carries "Assigned to me"', () => {
    const dialog = source('src/components/EventDetailsDialog.tsx')
    expect(dialog).toContain("import { EventAssignments } from './calendar/EventAssignments'")
    expect(dialog).toMatch(/event\.shared_calendar_id && <EventAssignments [^>]*eventId=\{event\.owned_user_event_id \?\? event\.id\}/)
    // Existing participants and sharing stay in place.
    expect(dialog).toContain('<EventParticipants key={event.id}')
    expect(dialog).toContain('<EventShareButton')

    const panel = source('src/components/calendar/EventAssignments.tsx')
    expect(panel).toContain('/assignments?options=1')
    expect(panel).toContain("method: 'POST'")
    expect(panel).toContain("method: 'DELETE'")
    expect(panel).toContain("send('/api/assignments', { method: 'PATCH'")
    expect(panel).toContain('safeWorkLinks(work?.links)')
    expect(panel).toContain('rel="noopener noreferrer"')
    expect(panel).toContain('data.can_assign')

    const bell = source('src/components/notifications/NotificationBell.tsx')
    expect(bell).toContain("import { AssignedToMe } from './AssignedToMe'")
    expect(bell).toContain('<AssignedToMe />')
    expect(source('src/components/notifications/AssignedToMe.tsx')).toContain('/api/assignments?limit=')
  })
})
