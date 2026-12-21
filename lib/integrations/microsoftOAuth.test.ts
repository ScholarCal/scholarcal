import { describe, expect, it } from 'vitest'

import {
  MICROSOFT_BASE_SCOPES,
  buildMicrosoftRequestedScopes,
  mergeMicrosoftStoredScopes,
  parseMicrosoftRequestedScopes,
  resolveMicrosoftRefreshToken,
  serializeMicrosoftRequestedScopes,
} from './microsoftOAuth'
import {
  MICROSOFT_MAIL_READ_SCOPE,
  MICROSOFT_MAIL_READ_WRITE_SCOPE,
  MICROSOFT_MAIL_SCOPE,
} from './scopeCheck'

describe('Microsoft OAuth reconnect helpers', () => {
  it('TC-MSO-01: reconnect preserves existing grants and adds the requested capability', () => {
    const scopes = buildMicrosoftRequestedScopes(
      [MICROSOFT_MAIL_READ_SCOPE, 'custom.existing.scope'],
      'mail'
    )

    expect(scopes).toEqual([
      ...MICROSOFT_BASE_SCOPES,
      MICROSOFT_MAIL_READ_SCOPE,
      'custom.existing.scope',
      MICROSOFT_MAIL_SCOPE,
      MICROSOFT_MAIL_READ_WRITE_SCOPE,
    ])
  })

  it('TC-MSO-02: the exact requested scope set round-trips through the OAuth cookie', () => {
    const requested = buildMicrosoftRequestedScopes([MICROSOFT_MAIL_SCOPE], 'inbox')

    expect(parseMicrosoftRequestedScopes(serializeMicrosoftRequestedScopes(requested))).toEqual(requested)
  })

  it('TC-MSO-03: invalid or absent scope cookies fall back to the calendar baseline', () => {
    expect(parseMicrosoftRequestedScopes(undefined)).toEqual([...MICROSOFT_BASE_SCOPES])
    expect(parseMicrosoftRequestedScopes('{bad json')).toEqual([...MICROSOFT_BASE_SCOPES])
    expect(parseMicrosoftRequestedScopes(JSON.stringify(['', 7, null]))).toEqual([...MICROSOFT_BASE_SCOPES])
  })

  it('TC-MSO-04: a requested mail scope Microsoft did not grant is NOT persisted', () => {
    // The reconnect-loop bug: storing an ungranted mail scope makes the DB
    // check pass while the live Graph call 403s.
    const requested = buildMicrosoftRequestedScopes([MICROSOFT_MAIL_SCOPE], null)
    const stored = mergeMicrosoftStoredScopes({
      existingScopes: [MICROSOFT_MAIL_SCOPE],
      requestedScopes: requested,
      tokenResponseScope: 'offline_access User.Read Calendars.ReadWrite',
    })
    expect(stored).not.toContain(MICROSOFT_MAIL_SCOPE)
    expect(stored).toEqual(expect.arrayContaining([...MICROSOFT_BASE_SCOPES]))
  })

  it('TC-MSO-04b: a granted mail scope IS persisted (short-name match)', () => {
    const requested = buildMicrosoftRequestedScopes(null, 'mail')
    const stored = mergeMicrosoftStoredScopes({
      existingScopes: null,
      requestedScopes: requested,
      tokenResponseScope: 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite',
    })
    expect(stored).toContain(MICROSOFT_MAIL_SCOPE)
    expect(stored).toContain(MICROSOFT_MAIL_READ_WRITE_SCOPE)
  })

  it('TC-MSO-04c: with no token-response scope, the merged set is kept as-is', () => {
    const requested = buildMicrosoftRequestedScopes([MICROSOFT_MAIL_SCOPE], null)
    const stored = mergeMicrosoftStoredScopes({
      existingScopes: [MICROSOFT_MAIL_SCOPE],
      requestedScopes: requested,
      tokenResponseScope: null,
    })
    expect(stored).toContain(MICROSOFT_MAIL_SCOPE)
  })

  it('TC-MSO-05: an omitted or blank rotated refresh token preserves the existing token', () => {
    expect(resolveMicrosoftRefreshToken(undefined, 'refresh-existing')).toBe('refresh-existing')
    expect(resolveMicrosoftRefreshToken('   ', 'refresh-existing')).toBe('refresh-existing')
    expect(resolveMicrosoftRefreshToken('refresh-new', 'refresh-existing')).toBe('refresh-new')
    expect(resolveMicrosoftRefreshToken(undefined, null)).toBeNull()
  })
})
