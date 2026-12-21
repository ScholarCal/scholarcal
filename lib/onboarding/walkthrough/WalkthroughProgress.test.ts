import { describe, expect, it } from 'vitest'
import { WalkthroughProgress } from './WalkthroughProgress'
import type { WalkthroughEnvironment, WalkthroughStep } from './WalkthroughStep'

const everything: WalkthroughEnvironment = {
  notificationsSupported: true,
  contactPickerSupported: true,
  isNative: false,
}

const steps: WalkthroughStep[] = [
  { id: 'a', kind: 'screen', label: 'A', isAvailable: () => true },
  { id: 'b', kind: 'screen', label: 'B', isAvailable: (env) => env.notificationsSupported },
  { id: 'c', kind: 'spotlight', label: 'C', route: '/x', anchors: [], isAvailable: () => true },
]

describe('WalkthroughProgress', () => {
  it('TC-WT-01: starts at the first step and walks in order', () => {
    let progress = WalkthroughProgress.start(steps, everything)
    expect(progress.currentStepId).toBe('a')
    expect(progress.position).toEqual({ index: 0, total: 3 })

    progress = progress.complete()
    expect(progress.currentStepId).toBe('b')
    progress = progress.skip()
    expect(progress.currentStepId).toBe('c')
    progress = progress.complete()

    expect(progress.isFinished).toBe(true)
    expect(progress.toJSON()).toEqual({ current_step_id: null, completed: ['a', 'c'], skipped: ['b'] })
  })

  it('TC-WT-02: leaves steps the environment cannot run out of the sequence', () => {
    const progress = WalkthroughProgress.start(steps, { ...everything, notificationsSupported: false })
    expect(progress.position.total).toBe(2)
    expect(progress.complete().currentStepId).toBe('c')
  })

  it('TC-WT-03: back returns to the previous step and stops at the first', () => {
    const progress = WalkthroughProgress.start(steps, everything).complete().complete()
    expect(progress.back().currentStepId).toBe('b')
    expect(progress.back().back().back().currentStepId).toBe('a')
    expect(WalkthroughProgress.start(steps, everything).canGoBack).toBe(false)
  })

  it('TC-WT-04: skipAll finishes and counts every unhandled step as skipped', () => {
    const progress = WalkthroughProgress.start(steps, everything).complete().skipAll()
    expect(progress.isFinished).toBe(true)
    expect(progress.toJSON()).toEqual({ current_step_id: null, completed: ['a'], skipped: ['b', 'c'] })
  })

  it('TC-WT-05: resumes at the stored step after a redirect', () => {
    const stored = WalkthroughProgress.start(steps, everything).complete().toJSON()
    const resumed = WalkthroughProgress.resume(JSON.parse(JSON.stringify(stored)), steps, everything)
    expect(resumed.currentStepId).toBe('b')
    expect(resumed.completed).toEqual(['a'])
  })

  it('TC-WT-06: restarts on malformed stored progress instead of throwing', () => {
    for (const raw of [null, undefined, 'garbage', 42, [], { current_step_id: 7, completed: 'a' }]) {
      const resumed = WalkthroughProgress.resume(raw, steps, everything)
      expect(resumed.currentStepId).toBe('a')
    }
  })

  it('TC-WT-07: a stored step that no longer exists falls to the first unhandled step', () => {
    const resumed = WalkthroughProgress.resume(
      { current_step_id: 'removed', completed: ['a'], skipped: [] },
      steps,
      everything,
    )
    expect(resumed.currentStepId).toBe('b')
  })

  it('TC-WT-08: completing a step that was skipped earlier moves it to completed', () => {
    const progress = WalkthroughProgress.start(steps, everything).skip().back().complete()
    expect(progress.toJSON().completed).toEqual(['a'])
    expect(progress.toJSON().skipped).toEqual([])
  })

  it('TC-WT-09: moving forward skips a step already completed (after Back, or an old bookmark)', () => {
    // a done, b done, back to a, continue: lands on c, not b again.
    const progress = WalkthroughProgress.start(steps, everything).complete().complete().back().back()
    expect(progress.currentStepId).toBe('a')
    expect(progress.complete().currentStepId).toBe('c')
    // Skipped steps are still offered again.
    expect(WalkthroughProgress.start(steps, everything).skip().back().complete().currentStepId).toBe('b')
  })

  it('TC-WT-24: legacy ids map to the step that replaced them, or to finished', () => {
    const legacy = { old_b: 'b', gone: null }
    expect(WalkthroughProgress.resume({ current_step_id: 'old_b', completed: [], skipped: [] }, steps, everything, legacy).currentStepId).toBe('b')
    const finished = WalkthroughProgress.resume({ current_step_id: 'gone', completed: ['a'], skipped: [] }, steps, everything, legacy)
    expect(finished.isFinished).toBe(true)
    expect(finished.toJSON()).toEqual({ current_step_id: null, completed: ['a'], skipped: [] })
    // Completed old ids count their replacement as completed too, and stay listed.
    const mapped = WalkthroughProgress.resume({ current_step_id: 'a', completed: ['old_b'], skipped: [] }, steps, everything, legacy)
    expect(mapped.completed).toEqual(['old_b', 'b'])
    expect(mapped.complete().currentStepId).toBe('c')
  })

  it('TC-WT-25: mark records an id without moving the bookmark', () => {
    const progress = WalkthroughProgress.start(steps, everything).mark('invite')
    expect(progress.currentStepId).toBe('a')
    expect(progress.toJSON().completed).toEqual(['invite'])
    expect(progress.mark('invite')).toBe(progress)
  })
})
