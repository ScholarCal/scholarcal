import { describe, expect, it } from 'vitest'
import {
  DESKTOP_NAV_MIN_WIDTH,
  MOBILE_NAV_MAX_WIDTH,
  MOBILE_NAV_MEDIA_QUERY,
  navigationViewportForWidth,
} from './navigationViewport'

describe('navigationViewportForWidth', () => {
  it.each([
    ['phone portrait', 390],
    ['phone landscape', 844],
    ['tablet landscape', MOBILE_NAV_MAX_WIDTH],
  ])('keeps the mobile shell in %s orientation at %ipx', (_label, width) => {
    expect(navigationViewportForWidth(width)).toBe('mobile')
  })

  it('switches to desktop navigation at the desktop breakpoint', () => {
    expect(navigationViewportForWidth(DESKTOP_NAV_MIN_WIDTH)).toBe('desktop')
  })

  it('exports a media query with the same boundary as the width classifier', () => {
    expect(MOBILE_NAV_MEDIA_QUERY).toBe('(max-width: 1023px)')
  })
})
