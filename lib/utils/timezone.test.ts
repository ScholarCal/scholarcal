import { describe, expect, it } from 'vitest'
import { getTimezoneOffsetMinutes } from './timezone'

describe('study planner timezone offsets', () => {
  it('uses the supplied planning date for daylight saving time', () => {
    expect(getTimezoneOffsetMinutes('America/New_York', new Date('2026-09-19T03:36:39.552Z'))).toBe(240)
    expect(getTimezoneOffsetMinutes('America/New_York', new Date('2026-01-19T03:36:39.552Z'))).toBe(300)
  })
  it('does not interpret local midnight as the following day', () => {
    expect(getTimezoneOffsetMinutes('America/New_York', new Date('2026-09-19T04:00:00Z'))).toBe(240)
    expect(getTimezoneOffsetMinutes('Asia/Kolkata', new Date('2026-09-19T18:30:00Z'))).toBe(-330)
  })
})
