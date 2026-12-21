import { describe, expect, it } from 'vitest'
import { canScrollVertically, horizontalWheelAmount, wheelDeltaPixels } from './horizontalWheel'

describe('horizontal calendar wheel input', () => {
  it('TC-CAL-W1: converts the line units used by Linux mouse wheels to pixels', () => {
    expect(wheelDeltaPixels({ deltaY: 3, deltaMode: 1 }, 900)).toBe(120)
    expect(wheelDeltaPixels({ deltaY: -2, deltaMode: 1 }, 900)).toBe(-80)
  })

  it('TC-CAL-W2: preserves pixel trackpad deltas and page-based deltas', () => {
    expect(wheelDeltaPixels({ deltaY: 72, deltaMode: 0 }, 900)).toBe(72)
    expect(wheelDeltaPixels({ deltaY: 1, deltaMode: 2 }, 900)).toBe(900)
  })

  it('TC-CAL-W3: leaves an inner time grid in control until it reaches an edge', () => {
    expect(canScrollVertically(500, 600, 1500, 100)).toBe(true)
    expect(canScrollVertically(900, 600, 1500, 100)).toBe(false)
    expect(canScrollVertically(0, 600, 1500, -100)).toBe(false)
    expect(canScrollVertically(500, 600, 1500, -100)).toBe(true)
  })

  it('TC-CAL-W4: one conventional Linux wheel detent advances one page', () => {
    expect(horizontalWheelAmount({ deltaY: 3, deltaMode: 1 }, 900)).toBe(900)
    expect(horizontalWheelAmount({ deltaY: -100, deltaMode: 0 }, 900)).toBe(-900)
    expect(horizontalWheelAmount({ deltaY: 12, deltaMode: 0 }, 900)).toBe(12)
  })
})
