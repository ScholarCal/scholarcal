import { Capacitor } from '@capacitor/core'
import { ScholarCalTabBar, type NativeTab } from '@scholarcal/capacitor-tabbar'
import { PRIMARY_TABS, SECONDARY_TABS, type TabDestination } from './tabNavigation'
import type { TabId } from '../types'

/**
 * The bar, when the platform can draw a real one.
 *
 * Apple's Liquid Glass refracts and magnifies what is behind it. CSS
 * `backdrop-filter` can blur and tint and nothing more, so the HTML bar was
 * never going to match it however carefully it was tuned — the gap is what the
 * rendering engine can do, not how the rules are written. On iOS the bar is a
 * real `UITabBar` and the effect is Apple's own; everywhere else the HTML bar
 * stays exactly as it was.
 */

/** SF Symbols for the bar. Chosen to read at 1:1 with the web icons. */
const SYSTEM_ICONS: Record<string, string> = {
  calendar: 'calendar',
  meetings: 'waveform',
  notes: 'note.text',
  more: 'ellipsis',
}

export function nativeTabBarAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios'
}

/** The bar's contents, in the same order the HTML bar renders them. */
export function buildNativeTabs(moreBadge: number): NativeTab[] {
  const primary: NativeTab[] = PRIMARY_TABS.map((destination: TabDestination) => ({
    id: destination.id,
    title: destination.label,
    systemIcon: SYSTEM_ICONS[destination.id] ?? 'circle',
  }))
  return [
    ...primary,
    {
      id: 'more',
      title: 'More',
      systemIcon: SYSTEM_ICONS.more,
      // A badge earned on a screen behind More still has to be visible from
      // the bar, or moving the screen would hide the notification with it.
      ...(moreBadge > 0 ? { badge: moreBadge > 99 ? '99+' : String(moreBadge) } : {}),
    },
  ]
}

/** Which bar button should read as current for the screen on show. */
export function nativeSelectionFor(tab: TabId): string | null {
  if (PRIMARY_TABS.some((destination) => destination.id === tab)) return tab
  if (SECONDARY_TABS.some((destination) => destination.id === tab)) return 'more'
  // The assistant is reached from the calendar's bubble and belongs to neither
  // group, so nothing is selected rather than something being wrongly lit.
  return null
}

/**
 * Whether the native bar should be configured right now (IOS-012).
 *
 * It waits for a signed-in user and their intro settings, and stays down only
 * while the intro is actually on screen. It used to wait on "the intro was
 * finished in this session", which is never true after a relaunch — so from
 * the second launch on the glass bar never came up and the HTML bar showed
 * instead.
 */
export function shouldConfigureNativeTabBar(state: {
  signedIn: boolean
  introSettingsLoaded: boolean
  showingOnboarding: boolean
  platformSupported: boolean
}): boolean {
  return state.signedIn && state.introSettingsLoaded && !state.showingOnboarding && state.platformSupported
}

/**
 * Shows or hides the bar, and does nothing at all off iOS.
 *
 * Failures are swallowed: the bar's visibility is never worth breaking a modal
 * over, and the plugin is simply absent on the web.
 */
export async function setNativeTabBarVisible(visible: boolean): Promise<void> {
  if (!nativeTabBarAvailable()) return
  await ScholarCalTabBar.setVisible({ visible }).catch(() => undefined)
}

/**
 * What to reserve beneath the content for the native bar.
 *
 * `configure` reports `intrinsicContentSize.height`, which is the bar's own
 * height and does not include the home-indicator inset it sits above — so the
 * inset has to be added here or content clears the bar's controls but not the
 * strip below them.
 *
 * Returns null for a height that cannot be trusted, so the caller leaves the
 * stylesheet's own value alone rather than reserving nothing.
 */
export function tabBarSpaceValue(height: number): string | null {
  if (!Number.isFinite(height) || height <= 0) return null
  return `calc(${height}px + env(safe-area-inset-bottom, 0px))`
}

/**
 * Publishes the measured height to the one variable every clearance derives
 * from, so the agenda pane, the FABs and the More sheet all correct together.
 */
export function applyTabBarSpace(height: number, root: { style: CSSStyleDeclaration } | null = document.documentElement): void {
  const value = tabBarSpaceValue(height)
  if (!value || !root) return
  root.style.setProperty('--tabbar-space', value)
}

export { ScholarCalTabBar }
