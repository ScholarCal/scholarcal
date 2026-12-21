import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { brandingFileError, brandingThumbnailUrl, normalizeBrandingColor } from './brandingClient'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('booking page branding settings card (BKL-007)', () => {
  it('TC-BKL-07-01: rejects wrong types and oversize files before upload', () => {
    expect(brandingFileError('logo', { type: 'image/svg+xml', size: 10 })).toMatch(/PNG, JPEG or WebP/)
    expect(brandingFileError('logo', { type: 'image/png', size: 1_000_001 })).toMatch(/1 MB/)
    expect(brandingFileError('background_image', { type: 'image/jpeg', size: 3_000_001 })).toMatch(/3 MB/)
    expect(brandingFileError('background_image', { type: 'image/webp', size: 3_000_000 })).toBeNull()
  })

  it('TC-BKL-07-02: thumbnails come from the owner route, cache-busted by updated_at', () => {
    expect(brandingThumbnailUrl('logo', '2026-11-19T10:00:00+00:00')).toBe('/api/booking-links/branding/logo?v=2026-11-19T10%3A00%3A00%2B00%3A00')
    expect(brandingThumbnailUrl('background', null)).toBe('/api/booking-links/branding/background?v=')
  })

  it('TC-BKL-07-03: only #rrggbb colours are saved', () => {
    expect(normalizeBrandingColor('#A1B2C3')).toBe('#a1b2c3')
    expect(normalizeBrandingColor('red')).toBeNull()
    expect(normalizeBrandingColor('#abc')).toBeNull()
  })

  it('TC-BKL-07-04: the card saves the colour on change (no Save colour button) and keeps the plan gate', () => {
    const card = read('../../src/components/booking/BookingPageBrandingControls.tsx')
    expect(card).not.toContain('Save colour')
    expect(card).toContain('COLOR_SAVE_DELAY_MS')
    expect(card).toContain('state.canCustomize')
    expect(card).toContain('href="/pricing"')
    expect(card).toMatch(/Change/)
    expect(card).toMatch(/Remove/)
  })

  it('TC-BKL-07-05: Meetings shows a Customize page link, not the branding controls; Settings has a Booking page tab', () => {
    const manager = read('../../src/components/booking/BookingLinkManager.tsx')
    expect(manager).not.toContain('<BookingPageBrandingControls')
    expect(manager).toContain('/settings?tab=booking')
    expect(manager).toContain('Customize page')
    const settings = read('../../src/components/settings/SettingsPage.tsx')
    expect(settings).toMatch(/'booking'/)
    expect(settings).toContain('<BookingPageBrandingControls')
  })
})

describe('BookingPageBrandingControls colour removal (BKL-007)', () => {
  it('TC-BKL-07-07: Remove cancels a pending swatch save before clearing the colour', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync('src/components/booking/BookingPageBrandingControls.tsx', 'utf8')
    const remove = source.indexOf("void save({ background_color: null }, 'Colour removed.')")
    expect(remove).toBeGreaterThan(0)
    const before = source.slice(Math.max(0, remove - 300), remove)
    expect(before).toContain('clearTimeout(colorTimer.current)')
    expect(before).toContain('colorTimer.current = null')
  })
})
