import { randomBytes } from 'node:crypto'

/**
 * A new booking-link slug: `book-` + 24 hex chars = 96 random bits
 * (BKL-004, docs/spec/calendar-scheduling.md). The slug is the only credential
 * a guest needs, so it must not be guessable. A UUID would not do: its version
 * and variant bits are fixed, leaving only 90 random bits in 24 hex chars.
 * Existing shorter slugs keep working.
 */
export function newBookingSlug(): string {
  return `book-${randomBytes(12).toString('hex')}`
}
