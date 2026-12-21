/**
 * Which destinations sit in the bottom bar, and which live behind "More".
 *
 * Seven tabs in a bar that is one thumb wide gave every one of them a 10px
 * label and no room to breathe. Four is what fits: the things opened many
 * times a day stay in the bar, and the rest move one tap away rather than
 * competing for the same strip.
 *
 * Expressed as data so the bar, the More sheet, and the highlight rule all
 * read the same list — and so a deep link into a secondary destination still
 * resolves, which is what breaks when a tab is simply deleted.
 */

import type { TabId } from '../types'

export type TabDestination = {
  id: TabId
  label: string
  /** What the More sheet says about it. Unused in the bar. */
  description?: string
}

/**
 * In the bar, in order. `more` is not a screen — it opens the sheet.
 *
 * Assistant is not here: the calendar's assistant bubble is the way in, so a
 * whole tab spent on a second door to the same room was redundant. Meetings
 * takes the slot, because recording needs to be one tap from anywhere.
 */
export const PRIMARY_TABS: readonly TabDestination[] = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'notes', label: 'Notes' },
]

/** Behind More, in order. Every one is still a real, deep-linkable screen. */
export const SECONDARY_TABS: readonly TabDestination[] = [
  { id: 'tasks', label: 'Tasks', description: 'Assignments and to-dos' },
  { id: 'contacts', label: 'Contacts', description: 'People and agent pairing' },
  { id: 'settings', label: 'Settings', description: 'Calendars, integrations, account' },
]

/**
 * Screens reached from a control rather than from a menu.
 *
 * The assistant opens from the calendar's own bubble, so listing it again in
 * More would be the third door to one room. It stays a real destination — deep
 * links and history restore must still resolve it — just not a menu entry.
 */
export const DIRECT_TABS: readonly TabDestination[] = [
  { id: 'assistant', label: 'Assistant' },
]

export const ALL_TABS: readonly TabDestination[] = [...PRIMARY_TABS, ...SECONDARY_TABS, ...DIRECT_TABS]

export function isPrimaryTab(tab: TabId): boolean {
  return PRIMARY_TABS.some((destination) => destination.id === tab)
}

export function isSecondaryTab(tab: TabId): boolean {
  return SECONDARY_TABS.some((destination) => destination.id === tab)
}

export function tabLabel(tab: TabId): string {
  return ALL_TABS.find((destination) => destination.id === tab)?.label ?? tab
}

/**
 * Which bar button reads as current for the screen on show.
 *
 * A secondary screen lights up More, so the bar never looks as though nothing
 * is selected while Settings fills the display. A direct screen lights nothing,
 * because claiming it came from More would be a lie about where it lives.
 */
export function activeBarButton(tab: TabId): TabId | 'more' | null {
  if (isPrimaryTab(tab)) return tab
  return isSecondaryTab(tab) ? 'more' : null
}

/** Notifications that belong to a secondary screen still need to be seen. */
export function moreBadgeCount(counts: Partial<Record<TabId, number>>): number {
  return SECONDARY_TABS.reduce((total, destination) => total + (counts[destination.id] ?? 0), 0)
}
