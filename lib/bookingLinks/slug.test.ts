import { describe, expect, it } from 'vitest'
import { isValidBookingSlug } from './publicLink'
import { newBookingSlug } from './slug'

describe('newBookingSlug (BKL-004)', () => {
  it('TC-BKL-SLUG-01: is book- plus 24 lowercase hex chars (96 random bits) and passes the slug format', () => {
    for (let i = 0; i < 200; i += 1) {
      const slug = newBookingSlug()
      expect(slug).toMatch(/^book-[0-9a-f]{24}$/)
      expect(slug.length).toBe(29)
      expect(isValidBookingSlug(slug)).toBe(true)
    }
  })

  it('TC-BKL-SLUG-02: uses every hex digit in every position (no fixed UUID version/variant nibbles)', () => {
    const seen = Array.from({ length: 24 }, () => new Set<string>())
    for (let i = 0; i < 2000; i += 1) {
      const hex = newBookingSlug().slice(5)
      for (let j = 0; j < 24; j += 1) seen[j].add(hex[j])
    }
    // A UUID-derived slug pins position 12 to '4' and position 16 to 8..b.
    for (const position of seen) expect(position.size).toBe(16)
  })

  it('TC-BKL-SLUG-03: does not repeat', () => {
    const slugs = new Set(Array.from({ length: 1000 }, () => newBookingSlug()))
    expect(slugs.size).toBe(1000)
  })
})
