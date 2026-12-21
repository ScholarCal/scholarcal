import { describe, expect, it } from 'vitest'
import { tabBarSpaceValue } from './nativeTabBar'

/**
 * The More sheet's last row sat under the tab bar.
 *
 * `--tabbar-space` shipped as 3.75rem, measured against the old floating HTML
 * capsule. A real UITabBar reports ~49pt of its own and sits above a ~34pt
 * home-indicator strip, so about 23px went unreserved — exactly one clipped
 * line. The bar knows its height; this turns that number into the reservation.
 */
describe('tabBarSpaceValue', () => {
  it('TC-TABSPACE-1: adds the home-indicator inset to the reported height', () => {
    // configure() reports intrinsicContentSize.height, which stops at the top
    // of the indicator strip rather than the bottom of the screen.
    expect(tabBarSpaceValue(49)).toBe('calc(49px + env(safe-area-inset-bottom, 0px))')
  })

  it('TC-TABSPACE-2: a height that cannot be trusted changes nothing', () => {
    // Returning "0px" would reserve nothing at all and put every screen's last
    // row under the bar — strictly worse than the stylesheet's own guess.
    expect(tabBarSpaceValue(0)).toBeNull()
    expect(tabBarSpaceValue(-10)).toBeNull()
    expect(tabBarSpaceValue(Number.NaN)).toBeNull()
    expect(tabBarSpaceValue(Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('TC-TABSPACE-3: a fractional height survives, since points are not pixels', () => {
    expect(tabBarSpaceValue(48.5)).toBe('calc(48.5px + env(safe-area-inset-bottom, 0px))')
  })
})
