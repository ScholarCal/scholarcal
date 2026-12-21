import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  getAssistantDockClasses,
  getAssistantDockPosition,
  getAssistantRestoreButtonClasses,
  nextAssistantHiddenState,
  shouldShowAssistantToolbarRestore,
} from './assistantRestore'

describe('assistant restore affordance', () => {
  it('TC-CHAT-RESTORE-01: a collapsed assistant remains restorable on mobile and desktop', () => {
    const dockClasses = getAssistantDockClasses()
    const buttonClasses = getAssistantRestoreButtonClasses()

    expect(dockClasses).not.toContain('hidden')
    expect(getAssistantDockPosition(true, true).bottom).toContain('5rem')
    expect(getAssistantDockPosition(true, false).zIndex).toBe(80)
    expect(buttonClasses.split(/\s+/)).toContain('flex')
    expect(buttonClasses.split(/\s+/)).not.toContain('hidden')
    expect(buttonClasses).not.toMatch(/(?:^|\s)(?:sm|md|lg|xl):hidden(?:\s|$)/)
  })

  it('TC-CHAT-RESTORE-02: the expanded assistant uses the normal dock offset', () => {
    expect(getAssistantDockPosition(false, false)).toEqual({
      bottom: 'max(1.5rem, env(safe-area-inset-bottom, 0px))',
      zIndex: 40,
    })
  })

  it('TC-REPORT-UI-03: the expanded mobile assistant clears bottom navigation controls', () => {
    expect(getAssistantDockPosition(false, true)).toEqual({
      bottom: 'max(5rem, calc(env(safe-area-inset-bottom, 0px) + 4rem))',
      zIndex: 40,
    })
  })

  it('TC-CHAT-RESTORE-03: desktop gets a second toolbar recovery control', () => {
    expect(shouldShowAssistantToolbarRestore(true, false)).toBe(true)
    expect(shouldShowAssistantToolbarRestore(false, false)).toBe(false)
    expect(shouldShowAssistantToolbarRestore(true, true)).toBe(false)
  })

  it('TC-CHAT-MOBILE-TOGGLE-01: the mobile AI control collapses an open assistant', () => {
    expect(nextAssistantHiddenState(false)).toBe(true)
  })

  it('TC-CHAT-MOBILE-TOGGLE-02: the same control restores a collapsed assistant', () => {
    expect(nextAssistantHiddenState(true)).toBe(false)
  })

  it('TC-CHAT-MOBILE-TOGGLE-03: repeated taps produce deterministic alternating state', () => {
    const afterFirstTap = nextAssistantHiddenState(false)
    const afterSecondTap = nextAssistantHiddenState(afterFirstTap)

    expect(afterFirstTap).toBe(true)
    expect(afterSecondTap).toBe(false)
  })
})

it('TC-CHAT-RESTORE-04: the mint rim is static unless motion is allowed', () => {
  const css = readFileSync('app/globals.css', 'utf8')
  const dashboard = readFileSync('app/(app)/dashboard/page.tsx', 'utf8')
  expect(dashboard).toContain('data-assistant-restore')
  const pill = css.match(/\[data-assistant-restore\] \{([^}]+)\}/)?.[1] ?? ''
  expect(pill).toContain('min-height: 44px')
  expect(pill).toContain('#a3fadc')
  expect(pill).toContain('box-shadow:')
  expect(css).toMatch(/\[data-assistant-restore\]::after \{[^}]*inset: 2px/)
  expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\[data-assistant-restore\]::before \{[^}]*conic-gradient[^}]*animation: assistant-sweep 3s linear infinite/)
  expect(css.match(/animation: assistant-sweep/g)).toHaveLength(1)
  expect(css).toContain('rotate(1turn)')
})
