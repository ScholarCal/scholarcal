import { writableImportDestinations, type CalendarDestinationOption } from './destinationOptions'

/**
 * Whether the schedule import can run, and when it cannot, why.
 *
 * The upload button was disabled by a single expression ORing five unrelated
 * conditions together. That is fine for deciding *whether* to disable and
 * useless for saying anything about it, so the button simply went grey and the
 * user was left to guess which of the five applied. When the cause was one they
 * could not act on — their personal calendar filtered out of the picker — there
 * was nothing to guess at and no way forward.
 *
 * Each condition is a named rule with its own message, checked in order, first
 * match winning. Order is the interesting part: it runs from the states the user
 * cannot act on (still loading, nothing writable) to the ones they can (pick a
 * calendar, choose a file), so the message always names the thing actually
 * standing in the way rather than whichever check happened to be written first.
 *
 * Adding a condition means adding a rule to the chain, not editing an expression
 * every existing condition shares.
 */

export type ImportBlockerCode =
  | 'UPLOAD_IN_FLIGHT'
  | 'CALENDARS_LOADING'
  | 'NO_WRITABLE_CALENDAR'
  | 'NO_DESTINATION_SELECTED'
  | 'NO_FILES_CHOSEN'

export type ImportFormState = {
  uploading: boolean
  calendarsLoading: boolean
  destinations: readonly CalendarDestinationOption[]
  selectedDestinationId: string
  fileCount: number
}

export type ImportReadiness =
  | { ready: true }
  | { ready: false; code: ImportBlockerCode; message: string }

type ImportBlocker = {
  code: ImportBlockerCode
  /** True when this rule is what is standing in the way. */
  blocks: (state: ImportFormState) => boolean
  message: (state: ImportFormState) => string
}

const BLOCKERS: readonly ImportBlocker[] = [
  {
    code: 'UPLOAD_IN_FLIGHT',
    blocks: (state) => state.uploading,
    message: () => 'Import in progress…',
  },
  {
    code: 'CALENDARS_LOADING',
    blocks: (state) => state.calendarsLoading,
    message: () => 'Loading your calendars…',
  },
  {
    // Genuinely nothing to import into: every calendar is view-only, or the
    // calendar list failed to load. Unlike the old behaviour, hiding a calendar
    // can no longer produce this state.
    code: 'NO_WRITABLE_CALENDAR',
    blocks: (state) => writableImportDestinations(state.destinations).length === 0,
    message: () => 'You do not have edit access to any calendar, so there is nowhere to import to.',
  },
  {
    code: 'NO_DESTINATION_SELECTED',
    blocks: (state) => state.selectedDestinationId.trim().length === 0,
    message: () => 'Choose a destination calendar.',
  },
  {
    code: 'NO_FILES_CHOSEN',
    blocks: (state) => state.fileCount <= 0,
    message: () => 'Choose at least one schedule file to import.',
  },
]

export function describeImportReadiness(state: ImportFormState): ImportReadiness {
  for (const blocker of BLOCKERS) {
    if (blocker.blocks(state)) {
      return { ready: false, code: blocker.code, message: blocker.message(state) }
    }
  }
  return { ready: true }
}
