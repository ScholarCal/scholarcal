import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PagerSettler, type SettleOutcome } from './pagerSettler'

describe('PagerSettler', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function setup() {
    const outcomes: SettleOutcome[] = []
    const settler = new PagerSettler((outcome) => outcomes.push(outcome), 140)
    let position = { scrollLeft: 500, pageWidth: 500 }
    const scrollTo = (scrollLeft: number) => {
      position = { ...position, scrollLeft }
      settler.scrolled(() => position)
    }
    return { outcomes, settler, scrollTo }
  }

  it('TC-CAL-S1: a swipe that rests on the next page shifts forward once, after scrolling stops', () => {
    const { outcomes, scrollTo } = setup()
    scrollTo(700); scrollTo(900); scrollTo(1000)
    vi.advanceTimersByTime(100)
    expect(outcomes).toEqual([])
    vi.advanceTimersByTime(60)
    expect(outcomes).toEqual([{ kind: 'shift', delta: 1 }])
  })

  it('TC-CAL-S2: resting on the previous page shifts back', () => {
    const { outcomes, scrollTo } = setup()
    scrollTo(0)
    vi.advanceTimersByTime(200)
    expect(outcomes).toEqual([{ kind: 'shift', delta: -1 }])
  })

  it('TC-CAL-S3: a small nudge snaps back; the recentre itself is a no-op', () => {
    const { outcomes, scrollTo } = setup()
    scrollTo(620)
    vi.advanceTimersByTime(200)
    scrollTo(500)
    vi.advanceTimersByTime(200)
    expect(outcomes).toEqual([{ kind: 'snap-back' }, { kind: 'rest' }])
  })

  it('TC-CAL-S4: nothing fires after dispose', () => {
    const { outcomes, settler, scrollTo } = setup()
    scrollTo(1000)
    settler.dispose()
    vi.advanceTimersByTime(500)
    expect(outcomes).toEqual([])
  })
  it('TC-CAL-S5: schedules through the global timer, the way a browser demands', () => {
    // Browsers throw "Illegal invocation" for setTimeout called as a method of
    // anything but the global object. Node does not, so this stands in for it.
    const realSetTimeout = globalThis.setTimeout
    const strict = function (this: unknown, callback: () => void, ms?: number) {
      if (this !== globalThis && this !== undefined) throw new TypeError('Illegal invocation')
      return realSetTimeout(callback, ms)
    }
    globalThis.setTimeout = strict as unknown as typeof globalThis.setTimeout
    try {
      const outcomes: SettleOutcome[] = []
      const settler = new PagerSettler((outcome) => outcomes.push(outcome), 10)
      expect(() => settler.scrolled(() => ({ scrollLeft: 0, pageWidth: 500 }))).not.toThrow()
      vi.advanceTimersByTime(50)
      expect(outcomes).toEqual([{ kind: 'shift', delta: -1 }])
    } finally {
      globalThis.setTimeout = realSetTimeout
    }
  })
})
