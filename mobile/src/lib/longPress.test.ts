import { describe, expect, it } from 'vitest'
import { hasMovedTooFarForLongPress, LONG_PRESS_MOVE_TOLERANCE_PX } from './longPress'

describe('hasMovedTooFarForLongPress', () => {
  it('tolerates a finger held still', () => {
    expect(hasMovedTooFarForLongPress({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(false)
  })

  it('tolerates jitter under the threshold', () => {
    expect(hasMovedTooFarForLongPress({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(false)
  })

  it('treats travel past the threshold as a scroll, not a press', () => {
    expect(hasMovedTooFarForLongPress({ x: 0, y: 0 }, { x: 0, y: LONG_PRESS_MOVE_TOLERANCE_PX + 1 })).toBe(true)
  })

  it('measures diagonal travel by straight-line distance', () => {
    // 6-8-10 triangle: exactly 10px away, at the boundary.
    expect(hasMovedTooFarForLongPress({ x: 0, y: 0 }, { x: 6, y: 8 })).toBe(false)
    expect(hasMovedTooFarForLongPress({ x: 0, y: 0 }, { x: 6, y: 9 })).toBe(true)
  })
})
