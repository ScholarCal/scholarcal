import { beforeEach, describe, expect, it } from 'vitest'
import { ModalDepth } from './modalDepth'

describe('ModalDepth', () => {
  let depth: ModalDepth

  beforeEach(() => { depth = new ModalDepth() })

  it('TC-MODAL-1: the first sheet hides the bar and the last one brings it back', () => {
    expect(depth.open()).toBe(true)
    expect(depth.close()).toBe(true)
  })

  it('TC-MODAL-2: a nested sheet does not hide or show anything itself', () => {
    // The equation editor opening over the note editor. Only the outermost
    // sheet owns the bar; the inner one must not touch it.
    expect(depth.open()).toBe(true)
    expect(depth.open()).toBe(false)
    expect(depth.close()).toBe(false)
    expect(depth.close()).toBe(true)
  })

  it('TC-MODAL-3: closing more than was opened never goes negative', () => {
    // A negative depth would swallow the next real hide, leaving the bar over
    // the following sheet.
    expect(depth.close()).toBe(false)
    expect(depth.openCount).toBe(0)
    expect(depth.open()).toBe(true)
  })

  it('TC-MODAL-4: reports how many are open', () => {
    depth.open(); depth.open()
    expect(depth.openCount).toBe(2)
    depth.close()
    expect(depth.openCount).toBe(1)
  })
})
