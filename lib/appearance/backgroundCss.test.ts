import { describe, expect, it } from 'vitest'
import { appBackgroundCss, backgroundImageCss } from './backgroundCss'

describe('backgroundImageCss', () => {
  it('TC-APP-01: paints presets and valid custom images, nothing for the default', () => {
    expect(backgroundImageCss({ type: 'preset', preset: 'default' })).toBeNull()
    expect(backgroundImageCss({ type: 'preset', preset: 'aurora' })).toMatch(/^linear-gradient/)
    expect(backgroundImageCss({ type: 'preset', preset: 'lake' }, 'https://scholarcal.com'))
      .toBe('url("https://scholarcal.com/images/backgrounds/lake.webp")')
    expect(backgroundImageCss({ type: 'custom', data: 'data:image/webp;base64,AAAA' })).toBe('url("data:image/webp;base64,AAAA")')
  })

  it('TC-APP-02: refuses a custom value that could break out of url()', () => {
    expect(backgroundImageCss({ type: 'custom', data: 'data:image/webp;base64,AA") ; x: url("evil' })).toBeNull()
  })
})

describe('appBackgroundCss', () => {
  it('TC-APP-03: the apps paint nothing when the account turned carry-over off', () => {
    const lake = { type: 'preset', preset: 'lake' } as const
    expect(appBackgroundCss(lake, false)).toBeNull()
    expect(appBackgroundCss(lake, true)).not.toBeNull()
  })
})
