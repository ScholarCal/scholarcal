import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  describeDestinationRole,
  importDestinationOptions,
  isSelectableDestination,
  resolveDefaultDestinationId,
  writableImportDestinations,
  type CalendarDestinationOption,
} from './destinationOptions'

const PERSONAL: CalendarDestinationOption = { id: 'personal', name: 'Personal', role: 'personal' }
const SHARED: CalendarDestinationOption = { id: 'a33e1d1e', name: 'Hanna and Ethan', role: 'owner' }
const READ_ONLY: CalendarDestinationOption = { id: 'shared-ro', name: 'Class Roster', role: 'viewer' }

const ALL = [PERSONAL, SHARED, READ_ONLY]

describe('visibility is not a write permission', () => {
  it('TC-IMD-01: offers Personal even when its eye toggle is off', () => {
    // The reported bug. The stored projection was ["a33e1d1e"] — one shared
    // calendar, no "personal" — and the picker ran its options through the same
    // visibility filter the grid uses, so Personal disappeared as a destination.
    // Nothing could be selected and the upload button could never un-grey.
    expect(importDestinationOptions(ALL)).toContainEqual(PERSONAL)
    expect(writableImportDestinations(ALL)).toContainEqual(PERSONAL)
  })

  it('TC-IMD-02: takes no visibility argument at all', () => {
    // Enforced by shape, not discipline: there is no parameter through which a
    // caller could reintroduce the filter.
    expect(importDestinationOptions).toHaveLength(1)
    expect(writableImportDestinations).toHaveLength(1)
  })
})

describe('what may be shown vs what may be written', () => {
  it('TC-IMD-03: lists a view-only calendar so it can be shown disabled', () => {
    // Missing entirely reads as a bug; present and disabled explains itself.
    expect(importDestinationOptions(ALL)).toContainEqual(READ_ONLY)
  })

  it('TC-IMD-04: never treats a view-only calendar as writable', () => {
    expect(writableImportDestinations(ALL)).not.toContainEqual(READ_ONLY)
    expect(isSelectableDestination(ALL, 'shared-ro')).toBe(false)
    expect(isSelectableDestination(ALL, 'a33e1d1e')).toBe(true)
  })

  it('TC-IMD-05: drops entries with no usable id', () => {
    expect(importDestinationOptions([...ALL, { id: '  ', name: 'Broken', role: 'owner' }])).toHaveLength(3)
  })
})

describe('the default selection', () => {
  it('TC-IMD-06: falls closed to Personal rather than a shared calendar', () => {
    // MASTER_SPEC ACX-004: an ambiguous write target resolves to the owner's
    // private calendar and MUST NOT resolve to a shared one. Defaulting a
    // schedule import to a calendar other people read would publish a class
    // timetable to them by accident.
    expect(resolveDefaultDestinationId(ALL, '')).toBe('personal')
  })

  it('TC-IMD-07: keeps a valid current choice untouched', () => {
    expect(resolveDefaultDestinationId(ALL, 'a33e1d1e')).toBe('a33e1d1e')
  })

  it('TC-IMD-08: replaces a choice that is no longer writable', () => {
    // Access can be revoked while the panel is open.
    expect(resolveDefaultDestinationId(ALL, 'shared-ro')).toBe('personal')
    expect(resolveDefaultDestinationId(ALL, 'deleted-calendar')).toBe('personal')
  })

  it('TC-IMD-09: uses the first writable calendar when Personal is absent', () => {
    expect(resolveDefaultDestinationId([READ_ONLY, SHARED], '')).toBe('a33e1d1e')
  })

  it('TC-IMD-10: resolves to nothing when nothing can be written to', () => {
    expect(resolveDefaultDestinationId([READ_ONLY], '')).toBe('')
    expect(resolveDefaultDestinationId([], '')).toBe('')
  })

  it('TC-IMD-11: is idempotent', () => {
    const once = resolveDefaultDestinationId(ALL, '')
    expect(resolveDefaultDestinationId(ALL, once)).toBe(once)
  })
})

describe('labels', () => {
  it('TC-IMD-12: distinguishes personal, shared, and view-only', () => {
    expect(describeDestinationRole('personal')).toBe(' (Personal)')
    expect(describeDestinationRole('viewer')).toBe(' (Shared · view only)')
    expect(describeDestinationRole('owner')).toBe(' (Shared)')
    expect(describeDestinationRole('editor')).toBe(' (Shared)')
  })
})

describe('the sidebar cannot reintroduce the coupling', () => {
  // A source-level guard, the same technique visibility.test.ts uses on the
  // dashboard. The unit tests above prove this module ignores visibility; they
  // cannot prove the one caller does, and the caller is where the bug lived.
  const sidebar = readFileSync(resolve(process.cwd(), 'src/components/Sidebar.tsx'), 'utf8')

  it('TC-IMD-13: the schedule picker does not filter by eye-toggle visibility', () => {
    expect(sidebar).not.toContain('filterToVisibleCalendars')
    expect(sidebar).not.toContain('subscribeToVisibleCalendarIds')
  })

  it('TC-IMD-14: the destination is resolved rather than left empty', () => {
    expect(sidebar).toContain('resolveDefaultDestinationId(scheduleDestinationOptions, current)')
  })

  it('TC-IMD-15: the upload button states why it is disabled', () => {
    // The original failure was unreadable precisely because it did not.
    expect(sidebar).toContain('disabled={!scheduleImportReadiness.ready}')
    expect(sidebar).toContain('scheduleImportReadiness.message')
  })
})
