import { describe, expect, it } from 'vitest'
import { parseSearchDate } from './searchDateParsing'

describe('parseSearchDate', () => {
  it('parses a month-day string', () => {
    const result = parseSearchDate('Sep 21')
    expect(result).not.toBeNull()
    expect(result?.getMonth()).toBe(8)
    expect(result?.getDate()).toBe(21)
  })

  it('parses an ISO date', () => {
    const result = parseSearchDate('2026-09-21')
    expect(result).not.toBeNull()
  })

  it('parses a slash-formatted date', () => {
    const result = parseSearchDate('9/21/2026')
    expect(result).not.toBeNull()
  })

  it('rejects a plain title with no digits', () => {
    expect(parseSearchDate('Lunch with Joseph')).toBeNull()
  })

  it('rejects an empty or near-empty query', () => {
    expect(parseSearchDate('')).toBeNull()
    expect(parseSearchDate('9')).toBeNull()
  })

  it('rejects text that merely contains a digit but is not a date', () => {
    expect(parseSearchDate('Room 204')).toBeNull()
  })

  it('rejects real event titles from this app that Date.parse alone would mistake for dates', () => {
    expect(parseSearchDate('COP 303')).toBeNull()
    expect(parseSearchDate('HW 1.2')).toBeNull()
    expect(parseSearchDate('Lab 1')).toBeNull()
  })

  it('parses a day-then-month date', () => {
    const result = parseSearchDate('21 September')
    expect(result).not.toBeNull()
    expect(result?.getMonth()).toBe(8)
    expect(result?.getDate()).toBe(21)
  })
})
