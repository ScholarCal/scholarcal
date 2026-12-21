import { describe, expect, it } from 'vitest'
import { resolveAssistantCalendarDestination } from './assistantDestination'
import type { AccessibleSharedCalendar } from './access'

const CALENDARS: AccessibleSharedCalendar[] = [
  { id: 'shared-1', name: 'Hanna and Ethan', role: 'owner', color: null, description: null },
  { id: 'shared-2', name: 'Project Team', role: 'editor', color: null, description: null },
  { id: 'shared-3', name: 'Leadership', role: 'viewer', color: null, description: null },
  { id: 'shared-family', name: 'Family', role: 'owner', color: null, description: null },
]

describe('resolveAssistantCalendarDestination', () => {
  it('asks about a likely typo instead of writing to Personal', () => {
    const result = resolveAssistantCalendarDestination('Add hi KK on my Famil Calendar', CALENDARS)
    expect(result).toMatchObject({ kind: 'clarification', code: 'SHARED_CALENDAR_AMBIGUOUS' })
    if (result.kind === 'clarification') expect(result.message).toContain('Family')
  })
  it('defaults to Personal when no calendar destination was requested', () => {
    const result = resolveAssistantCalendarDestination(
      'Schedule a meeting with Hanna and Ethan tomorrow at 3pm',
      CALENDARS,
    )
    expect(result.kind).toBe('personal')
    if (result.kind === 'personal') expect(result.destination.sharedCalendarId).toBeNull()
  })

  it('does not treat an attendee name as a destination when calendar is mentioned elsewhere', () => {
    const result = resolveAssistantCalendarDestination(
      'Check my calendar and schedule a meeting with Hanna and Ethan tomorrow at 3pm',
      CALENDARS,
    )
    expect(result.kind).toBe('personal')
    if (result.kind === 'personal') expect(result.destination.sharedCalendarId).toBeNull()
  })

  it('resolves an explicitly named writable shared calendar', () => {
    const result = resolveAssistantCalendarDestination(
      'Put class tomorrow at 3pm on the Hanna and Ethan calendar',
      CALENDARS,
    )
    expect(result.kind).toBe('shared')
    if (result.kind === 'shared') expect(result.destination.sharedCalendarId).toBe('shared-1')
  })

  it('resolves generic shared-calendar wording only when exactly one is writable', () => {
    const result = resolveAssistantCalendarDestination(
      'Add dinner tomorrow at 7 to the shared calendar',
      [CALENDARS[0], CALENDARS[2]],
    )
    expect(result.kind).toBe('shared')
    if (result.kind === 'shared') expect(result.destination.name).toBe('Hanna and Ethan')
  })

  it('asks which calendar when generic wording has multiple writable choices', () => {
    const result = resolveAssistantCalendarDestination(
      'Add dinner tomorrow at 7 to the shared calendar',
      CALENDARS,
    )
    expect(result).toMatchObject({ kind: 'clarification', code: 'SHARED_CALENDAR_AMBIGUOUS' })
  })

  it('refuses an explicitly named viewer calendar', () => {
    const result = resolveAssistantCalendarDestination(
      'Add the review to the Leadership calendar',
      CALENDARS,
    )
    expect(result).toMatchObject({ kind: 'clarification', code: 'SHARED_CALENDAR_READ_ONLY' })
  })
})
