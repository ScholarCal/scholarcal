import { describe, expect, it } from 'vitest'
import {
  SHORTCUTS,
  formatKeys,
  shortcutFor,
  shortcutProps,
  shortcutsByGroup,
} from './registry'

/**
 * The registry exists because two hand-written shortcut lists had already
 * drifted from the dispatcher. These guard the properties that make it usable
 * as the single source: no duplicate keys, no duplicate ids, and a hint that
 * always names a real shortcut.
 */

describe('SHORTCUTS', () => {
  it('TC-SC-01: no two shortcuts claim the same key', () => {
    const seen = new Map<string, string>()
    for (const shortcut of SHORTCUTS) {
      for (const key of shortcut.keys) {
        const owner = seen.get(key)
        expect(owner, `"${key}" is claimed by both ${owner} and ${shortcut.id}`).toBeUndefined()
        seen.set(key, shortcut.id)
      }
    }
  })

  it('TC-SC-02: ids are unique', () => {
    const ids = SHORTCUTS.map((shortcut) => shortcut.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('TC-SC-03: every shortcut has at least one key and a label', () => {
    for (const shortcut of SHORTCUTS) {
      expect(shortcut.keys.length).toBeGreaterThan(0)
      expect(shortcut.label.trim().length).toBeGreaterThan(0)
    }
  })

  it('TC-SC-04: covers the panels the guide points at', () => {
    // The tour tells users these keys exist; if one is dropped the tour lies.
    for (const id of ['toggleSidebar', 'toggleChat', 'sharedCalendars'] as const) {
      expect(shortcutFor(id)).toBeDefined()
    }
  })
})

describe('formatKeys', () => {
  it('TC-SC-05: shows a single key plainly and alternatives as a choice', () => {
    expect(formatKeys('toggleSidebar')).toBe('[')
    expect(formatKeys('toggleChat')).toBe('] or C')
  })
})

describe('shortcutProps', () => {
  it('TC-SC-06: gives a control both the hint hook and a plain tooltip', () => {
    const props = shortcutProps('goSettings') as Record<string, string>
    expect(props['data-shortcut']).toBe('goSettings')
    expect(props.title).toBe('Settings (6)')
  })

  it('TC-SC-07: returns nothing for an unknown id rather than a broken hint', () => {
    expect(shortcutProps('nope' as never)).toEqual({})
  })
})

describe('shortcutsByGroup', () => {
  it('TC-SC-08: every shortcut appears exactly once across the groups', () => {
    const grouped = shortcutsByGroup().flatMap((entry) => entry.shortcuts)
    expect(grouped).toHaveLength(SHORTCUTS.length)
    expect(new Set(grouped.map((s) => s.id)).size).toBe(SHORTCUTS.length)
  })
})
