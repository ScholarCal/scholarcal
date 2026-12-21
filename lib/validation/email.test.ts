import { describe, expect, it } from 'vitest'
import { isCompleteEmail, normalizeEmail } from './email'

describe('isCompleteEmail', () => {
  it('TC-VAL-01: accepts a complete, valid address', () => {
    expect(isCompleteEmail('person@example.com')).toBe(true)
    expect(isCompleteEmail('first.last+tag@sub.example.co')).toBe(true)
  })

  it('TC-VAL-02: rejects partial or malformed input', () => {
    expect(isCompleteEmail('')).toBe(false)
    expect(isCompleteEmail('person')).toBe(false)
    expect(isCompleteEmail('person@')).toBe(false)
    expect(isCompleteEmail('person@example')).toBe(false)
    expect(isCompleteEmail('person@example.')).toBe(false)
    expect(isCompleteEmail('@example.com')).toBe(false)
  })

  it('TC-VAL-03: trims surrounding whitespace before validating', () => {
    expect(isCompleteEmail('  person@example.com  ')).toBe(true)
    expect(isCompleteEmail('  person@  ')).toBe(false)
  })
})

describe('normalizeEmail', () => {
  it('lowercases and trims a valid address', () => {
    expect(normalizeEmail('  Person@Example.COM  ')).toBe('person@example.com')
  })

  it('falls back to a trimmed/lowercased value for invalid input', () => {
    expect(normalizeEmail('  Not An Email  ')).toBe('not an email')
  })
})
