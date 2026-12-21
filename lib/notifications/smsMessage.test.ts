import { describe, expect, it } from 'vitest'
import { composeSms, smsEncoding, smsLength, smsSegments, toGsmFriendly } from './smsMessage'

describe('encoding and segment accounting', () => {
  it('TC-SM-01: plain text stays GSM-7 and fits one segment', () => {
    expect(smsEncoding('Reminder: Stats Exam starts in 30 minutes.')).toBe('GSM-7')
    expect(smsSegments('Reminder: Stats Exam starts in 30 minutes.')).toBe(1)
  })

  it('TC-SM-02: a single curly apostrophe forces UCS-2', () => {
    // This is the expensive one: a pasted title with a smart quote more than
    // halves the per-segment budget. Escaped so the character survives editing.
    expect(smsEncoding('Reminder: Hanna’s call')).toBe('UCS-2')
    expect(smsEncoding("Reminder: Hanna's call")).toBe('GSM-7')
  })

  it('TC-SM-03: GSM-7 extended characters cost two positions', () => {
    expect(smsLength('[')).toBe(2)
    expect(smsLength('€')).toBe(2)
    expect(smsLength('a')).toBe(1)
  })

  it('TC-SM-04: counts segments at the GSM-7 boundaries', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1)
    expect(smsSegments('a'.repeat(161))).toBe(2)
    expect(smsSegments('a'.repeat(306))).toBe(2)
    expect(smsSegments('a'.repeat(307))).toBe(3)
  })

  it('TC-SM-05: counts segments at the UCS-2 boundaries', () => {
    // Cyrillic, not accented Latin: é is in the GSM-7 basic alphabet and would
    // not force UCS-2 at all.
    expect(smsSegments('й'.repeat(70))).toBe(1)
    expect(smsSegments('й'.repeat(71))).toBe(2)
  })

  it('TC-SM-06: toGsmFriendly rescues typographic characters', () => {
    expect(smsEncoding(toGsmFriendly('Hanna’s “call” — today…'))).toBe('GSM-7')
  })
})

describe('composeSms', () => {
  it('TC-SM-07: builds a one-segment reminder', () => {
    const result = composeSms({
      title: 'Reminder: Stats Exam',
      body: 'Stats Exam starts in 30 minutes.',
    })

    expect(result.text).toBe('ScholarCal: Reminder: Stats Exam: Stats Exam starts in 30 minutes.')
    expect(result.segments).toBe(1)
    expect(result.truncated).toBe(false)
  })

  it('TC-SM-08: normalizes smart punctuation so one segment stays one segment', () => {
    const result = composeSms({
      title: 'Reminder: Hanna’s call',
      body: 'Starts in 30 minutes — don’t be late…',
    })

    expect(result.encoding).toBe('GSM-7')
    expect(result.segments).toBe(1)
    expect(result.text).not.toContain('’')
  })

  it('TC-SM-09: trims the body rather than spilling into a second segment', () => {
    const result = composeSms({
      title: 'Reminder',
      body: 'x'.repeat(400),
    })

    expect(result.segments).toBe(1)
    expect(result.truncated).toBe(true)
    expect(smsLength(result.text)).toBeLessThanOrEqual(160)
  })

  it('TC-SM-10: never truncates away the URL or the opt-out notice', () => {
    const result = composeSms({
      title: 'Reminder',
      body: 'y'.repeat(400),
      url: 'https://scholarcal.com/calendar',
      includeOptOut: true,
    })

    expect(result.text).toContain('https://scholarcal.com/calendar')
    expect(result.text).toContain('Reply STOP to opt out.')
    expect(result.segments).toBe(1)
  })

  it('TC-SM-11: omits the opt-out notice once the user has opted in', () => {
    const result = composeSms({ title: 'Reminder', body: 'Starts soon.' })
    expect(result.text).not.toContain('Reply STOP')
  })

  it('TC-SM-12: degrades to a trimmed title when even that will not fit', () => {
    const result = composeSms({
      title: 'z'.repeat(300),
      body: 'anything',
      url: 'https://scholarcal.com/calendar',
    })

    expect(result.segments).toBe(1)
    expect(result.truncated).toBe(true)
    expect(result.text).toContain('https://scholarcal.com/calendar')
  })

  it('TC-SM-13: honours a larger segment allowance when the caller asks', () => {
    const result = composeSms({
      title: 'Reminder',
      body: 'w'.repeat(400),
      maxSegments: 3,
    })

    expect(result.segments).toBeLessThanOrEqual(3)
    expect(smsLength(result.text)).toBeGreaterThan(160)
  })

  it('TC-SM-14: identifies ScholarCal without duplicating an existing brand', () => {
    expect(composeSms({ title: 'Reminder', body: 'Starts soon.' }).text)
      .toMatch(/^ScholarCal:/)
    expect(composeSms({ title: 'ScholarCal: Reminder', body: 'Starts soon.' }).text)
      .not.toContain('ScholarCal: ScholarCal')
  })
})
