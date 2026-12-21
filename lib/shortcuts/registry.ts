/**
 * Every keyboard shortcut, in one place.
 *
 * There were two lists before — the dispatch switch in
 * `src/hooks/useKeyboardShortcuts.ts` and a hand-written array in the help
 * dialog — and they had already drifted: the help dialog never mentioned the
 * navigation keys it claimed to document, and nothing told a user which key ran
 * the button they were looking at. Anything that displays a shortcut now reads
 * it from here, so a key can only be wrong in one place.
 */

export type ShortcutId =
  | 'newEvent'
  | 'today'
  | 'viewMonth'
  | 'viewWeek'
  | 'viewDay'
  | 'previous'
  | 'next'
  | 'focusChat'
  | 'toggleChat'
  | 'toggleSidebar'
  | 'toggleEventsPanel'
  | 'sharedCalendars'
  | 'calendarDensity'
  | 'goCalendar'
  | 'goContacts'
  | 'goSettings'
  | 'goVideos'
  | 'goMeetings'
  | 'showHelp'
  | 'closeDialog'

export type ShortcutGroup = 'Calendar' | 'Panels' | 'Navigation' | 'General'

export type Shortcut = {
  id: ShortcutId
  /** Displayed exactly as typed; first entry is the canonical one. */
  keys: string[]
  label: string
  group: ShortcutGroup
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'newEvent', keys: ['N'], label: 'New event', group: 'Calendar' },
  { id: 'today', keys: ['T'], label: 'Jump to today', group: 'Calendar' },
  { id: 'viewMonth', keys: ['1'], label: 'Month view', group: 'Calendar' },
  { id: 'viewWeek', keys: ['2'], label: 'Week view', group: 'Calendar' },
  { id: 'viewDay', keys: ['3'], label: 'Day view', group: 'Calendar' },
  { id: 'previous', keys: ['←'], label: 'Previous period', group: 'Calendar' },
  { id: 'next', keys: ['→'], label: 'Next period', group: 'Calendar' },
  { id: 'calendarDensity', keys: ['D'], label: 'Comfortable / dense layout', group: 'Calendar' },

  { id: 'toggleSidebar', keys: ['['], label: 'Show / hide left sidebar', group: 'Panels' },
  { id: 'toggleChat', keys: [']', 'C'], label: 'Show / hide assistant', group: 'Panels' },
  { id: 'toggleEventsPanel', keys: ['E'], label: 'Show / hide events sidebar', group: 'Panels' },
  { id: 'sharedCalendars', keys: ['S'], label: 'Your calendars', group: 'Panels' },
  { id: 'focusChat', keys: ['/'], label: 'Type to the assistant', group: 'Panels' },

  { id: 'goCalendar', keys: ['4'], label: 'Calendar', group: 'Navigation' },
  { id: 'goContacts', keys: ['5'], label: 'Contacts', group: 'Navigation' },
  { id: 'goSettings', keys: ['6'], label: 'Settings', group: 'Navigation' },
  { id: 'goVideos', keys: ['7'], label: 'Video summaries', group: 'Navigation' },
  { id: 'goMeetings', keys: ['8'], label: 'Meetings', group: 'Navigation' },

  { id: 'showHelp', keys: ['?'], label: 'All shortcuts', group: 'General' },
  { id: 'closeDialog', keys: ['Esc'], label: 'Close', group: 'General' },
] as const

const BY_ID = new Map(SHORTCUTS.map((shortcut) => [shortcut.id, shortcut]))

export function shortcutFor(id: ShortcutId): Shortcut | undefined {
  return BY_ID.get(id)
}

/** "]" or "] or C" — what a hint actually shows. */
export function formatKeys(id: ShortcutId): string {
  const shortcut = BY_ID.get(id)
  if (!shortcut) return ''
  return shortcut.keys.join(' or ')
}

/**
 * Props to spread onto a control so it announces its own shortcut.
 *
 * The `data-shortcut` attribute is what the corner readout watches for, and
 * `title` gives the same information as an ordinary tooltip for anyone who
 * never looks at the corner. Both come from the registry, so a control cannot
 * advertise a key that does not exist.
 */
export function shortcutProps(id: ShortcutId): {
  'data-shortcut': ShortcutId
  title: string
} | Record<string, never> {
  const shortcut = BY_ID.get(id)
  if (!shortcut) return {}
  return {
    'data-shortcut': id,
    title: `${shortcut.label} (${formatKeys(id)})`,
  }
}

/** Grouped for the help dialog, preserving declaration order within a group. */
export function shortcutsByGroup(): Array<{ group: ShortcutGroup; shortcuts: Shortcut[] }> {
  const order: ShortcutGroup[] = ['Calendar', 'Panels', 'Navigation', 'General']
  return order
    .map((group) => ({ group, shortcuts: SHORTCUTS.filter((s) => s.group === group) }))
    .filter((entry) => entry.shortcuts.length > 0)
}
