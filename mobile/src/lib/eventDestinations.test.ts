import { describe, expect, it } from 'vitest'
import {
  EMPTY_SELECTION,
  defaultSelection,
  destinationOptions,
  destinationPayload,
  destinationSummary,
  isSelected,
  toggleDestination,
  type DestinationOption,
  type UnifiedCalendar,
} from './eventDestinations'

const google = (over: Partial<UnifiedCalendar> = {}): UnifiedCalendar => ({
  id: 'g1', name: 'Personal', provider: 'google', source: 'external', writable: true, ...over,
})

const shared = (over: Partial<UnifiedCalendar> = {}): UnifiedCalendar => ({
  id: 's1', name: 'Family', provider: 'scholarcal', source: 'shared', writable: true, role: 'owner', ...over,
})

const option = (id: string, kind: 'external' | 'shared'): DestinationOption =>
  ({ id, label: id, kind })

describe('destinationOptions', () => {
  it('TC-DEST-1: read-only and disconnected calendars are not offered', () => {
    // Offering one means the save is rejected after the person picked it.
    const options = destinationOptions([google({ id: 'ok' }), google({ id: 'ro', writable: false })])
    expect(options.map((o) => o.id)).toEqual(['ok'])
  })

  it('TC-DEST-2: the provider is in the label, since two calendars are often both "Calendar"', () => {
    const options = destinationOptions([
      google({ id: 'a', name: 'Calendar' }),
      google({ id: 'b', name: 'Calendar', provider: 'microsoft' }),
    ])
    expect(options.map((o) => o.label)).toEqual(['Calendar (Google)', 'Calendar (Outlook)'])
  })

  it('TC-DEST-3: shared calendars come first and carry no provider suffix', () => {
    // They decide where the event lives, which is the bigger choice.
    const options = destinationOptions([google({ id: 'g' }), shared({ id: 's' })])
    expect(options.map((o) => [o.id, o.kind, o.label])).toEqual([
      ['s', 'shared', 'Family'],
      ['g', 'external', 'Personal (Google)'],
    ])
  })

  it('TC-DEST-4: an unnamed calendar still reads as something', () => {
    expect(destinationOptions([google({ name: '  ' })])[0].label).toBe('Untitled calendar (Google)')
  })

  it('TC-DEST-5: an unknown provider is left unannotated rather than labelled wrongly', () => {
    expect(destinationOptions([google({ name: 'Work', provider: 'exchange' })])[0].label).toBe('Work')
  })

  it('TC-DEST-6: nothing connected offers nothing', () => {
    expect(destinationOptions([])).toEqual([])
  })
})

describe('defaultSelection', () => {
  it('TC-DEST-7: the account’s write-default wins, then its primary', () => {
    expect(defaultSelection([google({ id: 'a' }), google({ id: 'b', isWriteDefault: true })]))
      .toEqual({ calendarIds: ['b'], sharedCalendarIds: [] })
    expect(defaultSelection([google({ id: 'a' }), google({ id: 'b', isPrimary: true })]))
      .toEqual({ calendarIds: ['b'], sharedCalendarIds: [] })
  })

  it('TC-DEST-8: never just the first writable one', () => {
    // With several connections that is whichever happened to sort first, which
    // silently sends someone's events to a calendar they did not choose.
    expect(defaultSelection([google({ id: 'a' }), google({ id: 'b' })])).toEqual(EMPTY_SELECTION)
  })

  it('TC-DEST-9: a shared calendar is never preselected', () => {
    // Moving an event out of someone's own calendar is not done unasked, even
    // when the shared one is marked as a default.
    expect(defaultSelection([shared({ isWriteDefault: true, isPrimary: true })]))
      .toEqual(EMPTY_SELECTION)
  })

  it('TC-DEST-10: nothing connected means ScholarCal only', () => {
    expect(defaultSelection([])).toEqual(EMPTY_SELECTION)
  })
})

describe('toggleDestination', () => {
  it('TC-DEST-11: several external calendars can be on at once', () => {
    let selection = EMPTY_SELECTION
    selection = toggleDestination(selection, option('g1', 'external'))
    selection = toggleDestination(selection, option('m1', 'external'))
    expect(selection.calendarIds).toEqual(['g1', 'm1'])
  })

  it('TC-DEST-12: toggling one off leaves the others alone', () => {
    const selection = toggleDestination(
      { calendarIds: ['g1', 'm1'], sharedCalendarIds: [] },
      option('g1', 'external'),
    )
    expect(selection.calendarIds).toEqual(['m1'])
  })

  it('TC-DEST-13: a second shared calendar joins the first, in order', () => {
    // The order carries meaning: the first is the home, which decides who may
    // edit the event. Sorting this list would silently move the event.
    const selection = toggleDestination(
      { calendarIds: [], sharedCalendarIds: ['s1'] },
      option('s2', 'shared'),
    )
    expect(selection.sharedCalendarIds).toEqual(['s1', 's2'])
  })

  it('TC-DEST-14: tapping a chosen shared calendar again clears it', () => {
    expect(toggleDestination({ calendarIds: [], sharedCalendarIds: ['s1'] }, option('s1', 'shared')))
      .toEqual({ calendarIds: [], sharedCalendarIds: [] })
  })

  it('TC-DEST-14b: dropping the home promotes the next one', () => {
    // An event on any shared calendar always has a home; leaving it homeless
    // would send it to the person's personal calendar without being asked.
    expect(toggleDestination(
      { calendarIds: [], sharedCalendarIds: ['s1', 's2'] },
      option('s1', 'shared'),
    ).sharedCalendarIds).toEqual(['s2'])
  })

  it('TC-DEST-15: the two kinds do not interfere', () => {
    const selection = toggleDestination(
      { calendarIds: ['g1'], sharedCalendarIds: ['s1'] },
      option('m1', 'external'),
    )
    expect(selection).toEqual({ calendarIds: ['g1', 'm1'], sharedCalendarIds: ['s1'] })
  })
})

describe('isSelected', () => {
  it('TC-DEST-16: reads each kind from its own field', () => {
    const selection = { calendarIds: ['g1'], sharedCalendarIds: ['s1'] }
    expect(isSelected(selection, option('g1', 'external'))).toBe(true)
    expect(isSelected(selection, option('s1', 'shared'))).toBe(true)
    expect(isSelected(selection, option('g2', 'external'))).toBe(false)
    // An id that matches the shared one but is offered as external must not
    // read as selected.
    expect(isSelected(selection, option('s1', 'external'))).toBe(false)
  })
})

describe('destinationPayload', () => {
  it('TC-DEST-17: external calendars go to target_calendar_ids', () => {
    expect(destinationPayload({ calendarIds: ['g1', 'm1'], sharedCalendarIds: [] }))
      .toEqual({ target_calendar_ids: ['g1', 'm1'] })
  })

  it('TC-DEST-18: a shared calendar goes to its own field and drops provider replicas the route never makes', () => {
    // POST /api/events only creates Google/Outlook replicas for personal events
    // (no shared_calendar_id), so sending them would promise a copy that never happens.
    expect(destinationPayload({ calendarIds: ['g1'], sharedCalendarIds: ['s1'] }))
      .toEqual({ shared_calendar_id: 's1', target_calendar_ids: [] })
  })

  it('TC-DEST-18b: the first shared calendar is the home, the rest are links', () => {
    // shared_calendar_id decides who may edit; shared_calendar_ids only decide
    // who can see. Sending all of them as links would leave the event homeless.
    expect(destinationPayload({ calendarIds: [], sharedCalendarIds: ['s1', 's2', 's3'] }))
      .toEqual({ shared_calendar_id: 's1', shared_calendar_ids: ['s2', 's3'], target_calendar_ids: [] })
  })

  it('TC-DEST-19: choosing nothing sends no shared calendar and says ScholarCal only', () => {
    // Sending shared_calendar_id: null would be a different request from
    // omitting it, and the route treats the field as optional. An empty
    // target list alone would mean "saved defaults" to the route.
    expect(destinationPayload(EMPTY_SELECTION)).toEqual({ target_calendar_ids: [], scholarcal_only: true })
  })
})

describe('destinationSummary', () => {
  it('TC-DEST-20: says plainly where the event ends up', () => {
    const options = [option('s1', 'shared'), option('g1', 'external')]
    expect(destinationSummary(EMPTY_SELECTION, options)).toBe('Saved to ScholarCal only.')
    expect(destinationSummary({ calendarIds: ['g1'], sharedCalendarIds: [] }, options))
      .toBe('Also saved to g1.')
    expect(destinationSummary({ calendarIds: [], sharedCalendarIds: ['s1'] }, options))
      .toBe('Also saved to s1.')
  })

  it('TC-DEST-20b: does not claim a provider copy for an event on a shared calendar', () => {
    const options = [option('s1', 'shared'), option('g1', 'external')]
    expect(destinationSummary({ calendarIds: ['g1'], sharedCalendarIds: ['s1'] }, options))
      .toBe('Also saved to s1. Shared calendar events are not copied to g1.')
  })
})
