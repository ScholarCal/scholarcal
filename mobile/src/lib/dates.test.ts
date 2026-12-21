import { describe, expect, it } from 'vitest'
import { endOfView, moveAnchor, startOfView } from './dates'

describe('mobile calendar ranges', () => {
  it('builds a seven-day week starting on Sunday', () => {
    const anchor = new Date(2026, 6, 15, 12)
    const start = startOfView(anchor, 'week')
    const end = endOfView(anchor, 'week')
    expect(start.getDay()).toBe(0)
    expect(end.getTime() - start.getTime()).toBe(7 * 24 * 60 * 60 * 1000 - 1)
  })

  it('moves a day view one day at a time', () => {
    const anchor = new Date(2026, 6, 15, 12)
    expect(moveAnchor(anchor, 'day', 1).getDate()).toBe(16)
  })
})
