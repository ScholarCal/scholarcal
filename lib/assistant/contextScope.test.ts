import { describe, expect, it } from 'vitest'
import {
  resolveAssistantContextScope,
  type CalendarContextInput,
} from './contextScope'

/**
 * Spec: MASTER_SPEC.md section 5.2, ACX-001..007.
 *
 * Written before the implementation. The rule under test is that the calendar
 * being written to determines what the assistant may read, and that visibility
 * toggles are a display preference with no bearing on it.
 *
 * The failure this prevents: the owner has every calendar toggled on, asks the
 * assistant to put something on a calendar shared with another person, and a
 * private event's title, location, or attendees reaches an event that other
 * person can read.
 */

const PRIVATE_CAL: CalendarContextInput = {
  id: 'cal-private',
  kind: 'private',
  visibleToOwner: true,
}

const SHARED_WITH_HANNA: CalendarContextInput = {
  id: 'cal-shared',
  kind: 'shared',
  visibleToOwner: true,
  memberUserIds: ['owner-1', 'hanna-1'],
}

const SHARED_WITH_WORK: CalendarContextInput = {
  id: 'cal-work',
  kind: 'shared',
  visibleToOwner: true,
  memberUserIds: ['owner-1', 'colleague-1'],
}

const ALL_CALENDARS = [PRIVATE_CAL, SHARED_WITH_HANNA, SHARED_WITH_WORK]

function scopeFor(targetCalendarId: string, calendars = ALL_CALENDARS) {
  return resolveAssistantContextScope({
    ownerUserId: 'owner-1',
    targetCalendarId,
    calendars,
  })
}

describe('ACX-001: the write target determines the read scope', () => {
  it('TC-ACX-01: a private target may read full detail from the owner\'s own calendars', () => {
    const scope = scopeFor('cal-private')
    expect(scope.detailCalendarIds).toContain('cal-private')
  })

  it('TC-ACX-02: toggling calendars visible does not widen scope for a shared target', () => {
    // The reported concern: everything is toggled on, so the assistant "can see
    // everything". Visibility is a display preference, not an authorization.
    const allVisible = scopeFor('cal-shared', ALL_CALENDARS)
    const noneVisible = scopeFor(
      'cal-shared',
      ALL_CALENDARS.map((c) => ({ ...c, visibleToOwner: false })),
    )
    expect(allVisible.detailCalendarIds).toEqual(noneVisible.detailCalendarIds)
    expect(allVisible.busyOnlyCalendarIds).toEqual(noneVisible.busyOnlyCalendarIds)
  })
})

describe('ACX-002: a shared target sees private calendars as busy only', () => {
  it('TC-ACX-03: the private calendar contributes busy intervals, not detail', () => {
    const scope = scopeFor('cal-shared')
    expect(scope.busyOnlyCalendarIds).toContain('cal-private')
    expect(scope.detailCalendarIds).not.toContain('cal-private')
  })

  it('TC-ACX-04: the target calendar itself is readable in full', () => {
    // Members can already read it, so withholding detail would be pointless.
    const scope = scopeFor('cal-shared')
    expect(scope.detailCalendarIds).toContain('cal-shared')
  })

  it('TC-ACX-05: another shared calendar the target members cannot read is busy only', () => {
    // A work calendar Hanna is not on is as private to her as a personal one.
    const scope = scopeFor('cal-shared')
    expect(scope.busyOnlyCalendarIds).toContain('cal-work')
    expect(scope.detailCalendarIds).not.toContain('cal-work')
  })

  it('TC-ACX-06: names the fields that must never cross into a shared write', () => {
    const scope = scopeFor('cal-shared')
    for (const field of ['title', 'description', 'location', 'attendees']) {
      expect(scope.redactedFields).toContain(field)
    }
  })
})

describe('ACX-004: ambiguity fails closed', () => {
  it('TC-ACX-07: an unknown or missing target resolves to private, never shared', () => {
    for (const target of ['', 'cal-does-not-exist']) {
      const scope = scopeFor(target)
      expect(scope.targetKind).toBe('private')
      expect(scope.detailCalendarIds).not.toContain('cal-shared')
    }
  })
})

describe('ACX-007: role does not grant access to other members\' private detail', () => {
  it('TC-ACX-08: an editor on the shared calendar gets the same scope as a viewer', () => {
    const asEditor = resolveAssistantContextScope({
      ownerUserId: 'hanna-1',
      targetCalendarId: 'cal-shared',
      calendars: [SHARED_WITH_HANNA],
      viewerRole: 'editor',
    })
    const asViewer = resolveAssistantContextScope({
      ownerUserId: 'hanna-1',
      targetCalendarId: 'cal-shared',
      calendars: [SHARED_WITH_HANNA],
      viewerRole: 'viewer',
    })
    expect(asEditor.detailCalendarIds).toEqual(asViewer.detailCalendarIds)
    expect(asEditor.busyOnlyCalendarIds).toEqual(asViewer.busyOnlyCalendarIds)
  })
})

describe('ACX-006: the decision is auditable', () => {
  it('TC-ACX-09: the resolved scope reports the target it was computed for', () => {
    const scope = scopeFor('cal-shared')
    expect(scope.targetCalendarId).toBe('cal-shared')
    expect(scope.targetKind).toBe('shared')
  })
})
