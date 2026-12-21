import { describe, expect, it } from 'vitest'
import { buildNativeTabs, nativeSelectionFor, shouldConfigureNativeTabBar } from './nativeTabBar'
import { PRIMARY_TABS } from './tabNavigation'

describe('buildNativeTabs', () => {
  it('TC-NTB-1: the native bar mirrors the web bar, with More last', () => {
    const tabs = buildNativeTabs(0)
    expect(tabs.map((tab) => tab.id)).toEqual([
      ...PRIMARY_TABS.map((destination) => destination.id),
      'more',
    ])
  })

  it('TC-NTB-2: every tab carries an SF Symbol, never a blank icon', () => {
    for (const tab of buildNativeTabs(0)) {
      expect(tab.systemIcon.length).toBeGreaterThan(0)
      expect(tab.title.length).toBeGreaterThan(0)
    }
  })

  it('TC-NTB-3: a badge on a hidden screen still shows on More', () => {
    const more = buildNativeTabs(3).find((tab) => tab.id === 'more')
    expect(more?.badge).toBe('3')
  })

  it('TC-NTB-4: no badge means the key is absent, not an empty string', () => {
    // UITabBarItem shows a dot for an empty badgeValue, so "" is not "none".
    const more = buildNativeTabs(0).find((tab) => tab.id === 'more')
    expect(more).not.toHaveProperty('badge')
  })

  it('TC-NTB-5: a large count is capped rather than overflowing the pill', () => {
    expect(buildNativeTabs(150).find((tab) => tab.id === 'more')?.badge).toBe('99+')
  })
})

describe('nativeSelectionFor', () => {
  it('TC-NTB-6: a primary screen selects itself', () => {
    expect(nativeSelectionFor('calendar')).toBe('calendar')
    expect(nativeSelectionFor('notes')).toBe('notes')
  })

  it('TC-NTB-7: a screen behind More selects More', () => {
    expect(nativeSelectionFor('settings')).toBe('more')
    expect(nativeSelectionFor('contacts')).toBe('more')
    expect(nativeSelectionFor('tasks')).toBe('more')
  })

  it('TC-NTB-8: the assistant selects nothing, because it is in neither group', () => {
    // It opens from the calendar's bubble. Lighting More would claim it lives
    // somewhere it does not.
    expect(nativeSelectionFor('assistant')).toBeNull()
  })
})

describe('shouldConfigureNativeTabBar (IOS-012)', () => {
  const ready = { signedIn: true, introSettingsLoaded: true, showingOnboarding: false, platformSupported: true }

  it('TC-NTB-9: a relaunch with the intro already done brings up the glass bar', () => {
    // The regression: the bar waited on "intro finished in this session", which
    // is false on every relaunch, so the HTML bar showed instead of Liquid Glass.
    expect(shouldConfigureNativeTabBar(ready)).toBe(true)
  })

  it('TC-NTB-10: no bar while the intro is on screen or settings are unread', () => {
    expect(shouldConfigureNativeTabBar({ ...ready, showingOnboarding: true })).toBe(false)
    expect(shouldConfigureNativeTabBar({ ...ready, introSettingsLoaded: false })).toBe(false)
    expect(shouldConfigureNativeTabBar({ ...ready, signedIn: false })).toBe(false)
    expect(shouldConfigureNativeTabBar({ ...ready, platformSupported: false })).toBe(false)
  })
})
