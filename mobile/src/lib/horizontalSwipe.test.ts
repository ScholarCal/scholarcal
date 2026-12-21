import { describe, expect, it } from 'vitest'
import { swipeStep } from './horizontalSwipe'

describe('swipeStep (IOS-013)', () => {
  it('TC-SWIPE-1: a left swipe goes to the next period, a right swipe to the previous', () => {
    expect(swipeStep({ dx: -120, dy: 10, durationMs: 200 })).toBe(1)
    expect(swipeStep({ dx: 120, dy: -10, durationMs: 200 })).toBe(-1)
  })

  it('TC-SWIPE-2: vertical scrolling never changes the period', () => {
    expect(swipeStep({ dx: 70, dy: 200, durationMs: 200 })).toBeNull()
    expect(swipeStep({ dx: -80, dy: 60, durationMs: 200 })).toBeNull()
  })

  it('TC-SWIPE-3: short, slow, pinched or garbage gestures are ignored', () => {
    expect(swipeStep({ dx: -30, dy: 0, durationMs: 100 })).toBeNull()
    expect(swipeStep({ dx: -200, dy: 0, durationMs: 2000 })).toBeNull()
    expect(swipeStep({ dx: -200, dy: 0, durationMs: 200, touches: 2 })).toBeNull()
    expect(swipeStep({ dx: Number.NaN, dy: 0, durationMs: 200 })).toBeNull()
  })
})
