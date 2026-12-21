import { describe, expect, it, vi } from 'vitest'

import {
  NAVIGATION_OPEN_EVENT,
  announceNavigationOpen,
  subscribeToNavigationOpen,
} from './navigationEvents'

describe('navigation open coordination', () => {
  it('TC-REPORT-UI-01: opening navigation asks overlapping assistant surfaces to close', () => {
    const target = new EventTarget()
    const listener = vi.fn()
    const unsubscribe = subscribeToNavigationOpen(listener, target)

    announceNavigationOpen(target)

    expect(NAVIGATION_OPEN_EVENT).toBe('scholarcal:navigation-open')
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    announceNavigationOpen(target)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
