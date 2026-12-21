import { describe, expect, it } from 'vitest'
import {
  ALL_TABS,
  PRIMARY_TABS,
  SECONDARY_TABS,
  activeBarButton,
  isPrimaryTab,
  isSecondaryTab,
  moreBadgeCount,
  tabLabel,
} from './tabNavigation'
import type { TabId } from '../types'

const EVERY_TAB: TabId[] = ['calendar', 'tasks', 'notes', 'assistant', 'meetings', 'contacts', 'settings']

describe('tab navigation', () => {
  it('TC-NAV-1: the bar holds three screens plus More, not seven', () => {
    expect(PRIMARY_TABS.map((tab) => tab.id)).toEqual(['calendar', 'meetings', 'notes'])
    // Three screens + the More button = four bar buttons.
    expect(PRIMARY_TABS.length + 1).toBe(4)
  })

  it('TC-NAV-2: no screen was lost in the move', () => {
    expect(new Set(ALL_TABS.map((tab) => tab.id))).toEqual(new Set(EVERY_TAB))
    expect(ALL_TABS).toHaveLength(EVERY_TAB.length)
  })

  it('TC-NAV-3: no tab is in two groups at once', () => {
    for (const tab of EVERY_TAB) {
      expect(isPrimaryTab(tab) && isSecondaryTab(tab)).toBe(false)
    }
  })

  it('TC-NAV-8: the assistant is reachable but listed in neither menu', () => {
    // It opens from the calendar's own bubble; a More entry would be a third
    // door to one room. It must still survive a deep link and history restore.
    expect(ALL_TABS.map((tab) => tab.id)).toContain('assistant')
    expect(PRIMARY_TABS.map((tab) => tab.id)).not.toContain('assistant')
    expect(SECONDARY_TABS.map((tab) => tab.id)).not.toContain('assistant')
    // And it must not light up More, which is not where it lives.
    expect(activeBarButton('assistant')).toBeNull()
  })

  it('TC-NAV-4: a secondary screen lights up More, so the bar is never blank', () => {
    expect(activeBarButton('calendar')).toBe('calendar')
    expect(activeBarButton('notes')).toBe('notes')
    for (const tab of SECONDARY_TABS) {
      expect(activeBarButton(tab.id)).toBe('more')
    }
  })

  it('TC-NAV-5: a badge on a hidden screen still surfaces on More', () => {
    expect(moreBadgeCount({ contacts: 3, tasks: 1 })).toBe(4)
    // A badge on a screen still in the bar is shown there, not on More.
    expect(moreBadgeCount({ calendar: 9, notes: 2, meetings: 5 })).toBe(0)
    expect(moreBadgeCount({})).toBe(0)
  })

  it('TC-NAV-6: every destination behind More explains itself', () => {
    for (const tab of SECONDARY_TABS) {
      expect(tab.description?.length ?? 0).toBeGreaterThan(0)
    }
  })

  it('TC-NAV-7: every tab has a readable label', () => {
    for (const tab of EVERY_TAB) {
      expect(tabLabel(tab)).toMatch(/^[A-Z]/)
    }
  })
})
