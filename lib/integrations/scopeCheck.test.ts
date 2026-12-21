import { describe, expect, it } from 'vitest'
import {
  hasScope,
  hasGmailScope,
  hasGmailModifyScope,
  hasMicrosoftMailScope,
  GOOGLE_MAIL_SCOPE,
  GOOGLE_MAIL_MODIFY_SCOPE,
  GOOGLE_CALENDAR_SCOPE,
  MICROSOFT_MAIL_SCOPE,
  MICROSOFT_CALENDAR_SCOPE,
} from './scopeCheck'

describe('scopeCheck', () => {
  it('TC-SC-01: hasScope returns true when scope is present', () => {
    expect(hasScope([GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_SCOPE], GOOGLE_MAIL_SCOPE)).toBe(true)
  })

  it('TC-SC-02: hasScope returns false when scope is missing', () => {
    expect(hasScope([GOOGLE_CALENDAR_SCOPE], GOOGLE_MAIL_SCOPE)).toBe(false)
  })

  it('TC-SC-03: hasScope handles null/empty gracefully', () => {
    expect(hasScope(null, GOOGLE_MAIL_SCOPE)).toBe(false)
    expect(hasScope([], GOOGLE_MAIL_SCOPE)).toBe(false)
  })

  it('TC-SC-04: wrapper functions work correctly', () => {
    expect(hasGmailScope([GOOGLE_CALENDAR_SCOPE, GOOGLE_MAIL_SCOPE])).toBe(true)
    expect(hasGmailScope([GOOGLE_CALENDAR_SCOPE])).toBe(false)
    expect(hasGmailModifyScope([GOOGLE_MAIL_MODIFY_SCOPE])).toBe(true)
    expect(hasGmailModifyScope([GOOGLE_MAIL_SCOPE])).toBe(false)
    expect(hasMicrosoftMailScope([MICROSOFT_CALENDAR_SCOPE, MICROSOFT_MAIL_SCOPE])).toBe(true)
    expect(hasMicrosoftMailScope([MICROSOFT_CALENDAR_SCOPE])).toBe(false)
  })
})
