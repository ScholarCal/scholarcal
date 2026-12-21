import { afterEach, expect, it, vi } from 'vitest'
import { runScene } from './HomeAppearance'

afterEach(() => vi.unstubAllGlobals())
it.each([60, 75, 120, 144, 165, 240, 360])('advances by elapsed time at %i Hz and stops when paused', hz => {
  function simulate(hz: number) {
    let next: FrameRequestCallback | undefined
    let elapsed = 0
    vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
    vi.stubGlobal('performance', { now: () => 0 })
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => { next = draw; return 1 })
    vi.stubGlobal('cancelAnimationFrame', () => { next = undefined })
    const clock = { current: { speed: 0.35, wake: () => {} } }
    const stop = runScene(clock, step => { elapsed += step })
    for (let frame = 1; frame <= hz; frame++) next!(1000 * frame / hz)
    clock.current.speed = 0
    clock.current.wake()
    expect(next).toBeUndefined()
    stop()
    return elapsed
  }
  // A display refresh can fall just before the next scheduled paint.
  expect(Math.abs(simulate(hz) - 21)).toBeLessThanOrEqual(0.36)
})
