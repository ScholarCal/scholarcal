import { describe, expect, it } from 'vitest'
import { formatPhoneForDisplay, isValidPhoneInput, normalizePhoneForApi } from './phoneUi'

describe('phone verification UI formatting', () => {
  it('TC-PHONE-UI-01: normalizes common US input to E.164', () => {
    expect(normalizePhoneForApi('(650) 719-4643')).toBe('+16507194643')
    expect(normalizePhoneForApi('1-650-719-4643')).toBe('+16507194643')
  })

  it('TC-PHONE-UI-02: preserves explicitly international E.164 input', () => {
    expect(normalizePhoneForApi('+44 20 7946 0958')).toBe('+442079460958')
  })

  it('TC-PHONE-UI-03: refuses ambiguous international input without a plus', () => {
    expect(normalizePhoneForApi('44 20 7946 0958')).toBe('')
    expect(isValidPhoneInput('44 20 7946 0958')).toBe(false)
  })

  it('TC-PHONE-UI-04: formats a North-American number for confirmation', () => {
    expect(formatPhoneForDisplay('+16507194643')).toBe('+1 (650) 719-4643')
  })
})
