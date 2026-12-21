import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

let theme = 'dark'
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: theme, setTheme: vi.fn() }) }))

describe('TC-STD-012-THEME: the deck panel has a light/dark switch', () => {
  it('offers light mode in dark and dark mode in light', async () => {
    ;(globalThis as any).React = await import('react')
    const { ThemeSwitch } = await import('./CompanionDecks')
    expect(renderToStaticMarkup(createElement(ThemeSwitch))).toContain('Switch to light mode')
    theme = 'light'
    expect(renderToStaticMarkup(createElement(ThemeSwitch))).toContain('Switch to dark mode')
  })
})
