import { describe, expect, it } from 'vitest'
import {
  MAX_PULL_PX,
  PULL_THRESHOLD_PX,
  pullDistance,
  pullProgress,
  shouldRefresh,
} from './pullToRefresh'

describe('pullDistance', () => {
  it('TC-PULL-1: follows the finger at half speed', () => {
    // The lag is the signal that the content will spring back; matching the
    // finger exactly reads as the list having come loose.
    expect(pullDistance({ startY: 100, currentY: 200, scrollTop: 0 })).toBe(50)
  })

  it('TC-PULL-2: a pull that starts mid-list is a scroll, not a refresh', () => {
    // Hijacking it would make the list feel stuck halfway down.
    expect(pullDistance({ startY: 100, currentY: 300, scrollTop: 420 })).toBe(0)
  })

  it('TC-PULL-3: rubber-banding still counts as being at the top', () => {
    // iOS drives scrollTop negative at the top of a list. Testing for exactly 0
    // would miss the whole bounce, which is where the gesture usually starts.
    expect(pullDistance({ startY: 100, currentY: 200, scrollTop: -12 })).toBe(50)
  })

  it('TC-PULL-4: dragging upward from the top still scrolls', () => {
    expect(pullDistance({ startY: 300, currentY: 100, scrollTop: 0 })).toBe(0)
  })

  it('TC-PULL-5: a very long drag stops following', () => {
    expect(pullDistance({ startY: 0, currentY: 2000, scrollTop: 0 })).toBe(MAX_PULL_PX)
  })
})

describe('shouldRefresh', () => {
  it('TC-PULL-6: a short tug does not reload', () => {
    // Otherwise every slightly over-scrolled flick refetches the list.
    expect(shouldRefresh(PULL_THRESHOLD_PX - 1)).toBe(false)
    expect(shouldRefresh(0)).toBe(false)
  })

  it('TC-PULL-7: reaching the threshold does', () => {
    expect(shouldRefresh(PULL_THRESHOLD_PX)).toBe(true)
    expect(shouldRefresh(MAX_PULL_PX)).toBe(true)
  })
})

describe('pullProgress', () => {
  it('TC-PULL-8: completes exactly at the threshold, and goes no further', () => {
    // A full circle is the promise that releasing will do something, so it must
    // not fill early or keep filling afterwards.
    expect(pullProgress(PULL_THRESHOLD_PX / 2)).toBeCloseTo(0.5)
    expect(pullProgress(PULL_THRESHOLD_PX)).toBe(1)
    expect(pullProgress(MAX_PULL_PX)).toBe(1)
    expect(pullProgress(0)).toBe(0)
  })
})
