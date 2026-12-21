import { describe, expect, it } from 'vitest'

import {
  EARLY_SUPPORTER_EXCLUDED_EMAILS,
  addCalendarMonths,
  isEarlySupporterExcluded,
  offerTokenHash,
} from './earlySupporter'

describe('early supporter campaign policy', () => {
  it('excludes every review and testing account regardless of casing', () => {
    expect(EARLY_SUPPORTER_EXCLUDED_EMAILS).toHaveLength(5)
    expect(isEarlySupporterExcluded(' APP-REVIEW@SCHOLARCAL.COM ')).toBe(true)
    expect(isEarlySupporterExcluded('person@example.com')).toBe(false)
  })

  it('uses calendar months and ends on the last valid day of a shorter month', () => {
    expect(addCalendarMonths(new Date('2026-01-31T14:30:00.000Z'), 1).toISOString())
      .toBe('2026-02-28T14:30:00.000Z')
    expect(addCalendarMonths(new Date('2028-01-31T14:30:00.000Z'), 1).toISOString())
      .toBe('2028-02-29T14:30:00.000Z')
  })

  it('stores only a stable digest of an email-link token', () => {
    expect(offerTokenHash('example-token')).toMatch(/^[a-f0-9]{64}$/)
  })
})
