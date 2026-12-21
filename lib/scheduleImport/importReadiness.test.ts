import { describe, expect, it } from 'vitest'

import { describeImportReadiness, type ImportFormState } from './importReadiness'
import type { CalendarDestinationOption } from './destinationOptions'

const PERSONAL: CalendarDestinationOption = { id: 'personal', name: 'Personal', role: 'personal' }
const READ_ONLY: CalendarDestinationOption = { id: 'shared-ro', name: 'Class Roster', role: 'viewer' }

function state(overrides: Partial<ImportFormState> = {}): ImportFormState {
  return {
    uploading: false,
    calendarsLoading: false,
    destinations: [PERSONAL],
    selectedDestinationId: 'personal',
    fileCount: 1,
    ...overrides,
  }
}

describe('ready', () => {
  it('TC-IMR-01: a destination and a file is all it takes', () => {
    expect(describeImportReadiness(state())).toEqual({ ready: true })
  })
})

describe('every blocked state explains itself', () => {
  it('TC-IMR-02: no blocker is silent', () => {
    // The point of the change: a grey button used to be the entire explanation.
    const blocked: ImportFormState[] = [
      state({ uploading: true }),
      state({ calendarsLoading: true }),
      state({ destinations: [READ_ONLY], selectedDestinationId: '' }),
      state({ selectedDestinationId: '' }),
      state({ fileCount: 0 }),
    ]
    for (const candidate of blocked) {
      const readiness = describeImportReadiness(candidate)
      expect(readiness.ready, JSON.stringify(candidate)).toBe(false)
      if (!readiness.ready) expect(readiness.message.length).toBeGreaterThan(0)
    }
  })

  it('TC-IMR-03: names the missing destination', () => {
    const readiness = describeImportReadiness(state({ selectedDestinationId: '' }))
    expect(readiness).toMatchObject({ code: 'NO_DESTINATION_SELECTED' })
  })

  it('TC-IMR-04: names the missing file', () => {
    expect(describeImportReadiness(state({ fileCount: 0 }))).toMatchObject({ code: 'NO_FILES_CHOSEN' })
  })

  it('TC-IMR-05: whitespace is not a selection', () => {
    expect(describeImportReadiness(state({ selectedDestinationId: '   ' }))).toMatchObject({
      code: 'NO_DESTINATION_SELECTED',
    })
  })
})

describe('rule order', () => {
  it('TC-IMR-06: reports what the user can act on last, not first', () => {
    // Everything is missing at once. Telling someone to pick a file while their
    // calendars are still loading sends them at the wrong thing.
    expect(describeImportReadiness(state({
      calendarsLoading: true,
      selectedDestinationId: '',
      fileCount: 0,
    }))).toMatchObject({ code: 'CALENDARS_LOADING' })
  })

  it('TC-IMR-07: an in-flight import outranks everything', () => {
    expect(describeImportReadiness(state({ uploading: true, calendarsLoading: true }))).toMatchObject({
      code: 'UPLOAD_IN_FLIGHT',
    })
  })

  it('TC-IMR-08: no writable calendar is reported as such, not as an unmade choice', () => {
    // "Choose a destination calendar" is unactionable when there is none to choose.
    expect(describeImportReadiness(state({
      destinations: [READ_ONLY],
      selectedDestinationId: '',
    }))).toMatchObject({ code: 'NO_WRITABLE_CALENDAR' })
  })

  it('TC-IMR-09: hiding a calendar can no longer produce a blocked state', () => {
    // The regression this whole change exists to prevent. Visibility is not an
    // input here at all, so a hidden Personal is still a ready import.
    expect(describeImportReadiness(state({
      destinations: [PERSONAL, { id: 'a33e1d1e', name: 'Hanna and Ethan', role: 'owner' }],
      selectedDestinationId: 'personal',
    }))).toEqual({ ready: true })
  })
})
