import { describe, expect, it } from 'vitest'
import { sanitizeReturnTo, withConnectedFlag } from './oauthReturnTo'

describe('sanitizeReturnTo', () => {
  it('TC-OAUTH-RT-01: accepts same-origin paths only', () => {
    expect(sanitizeReturnTo('/meetings')).toBe('/meetings')
    expect(sanitizeReturnTo('/settings?tab=integrations')).toBe('/settings?tab=integrations')
    expect(sanitizeReturnTo('https://evil.example')).toBeNull()
    expect(sanitizeReturnTo('//evil.example')).toBeNull()
    expect(sanitizeReturnTo('/\\evil.example')).toBeNull()
    expect(sanitizeReturnTo('')).toBeNull()
    expect(sanitizeReturnTo(null)).toBeNull()
  })

  it('TC-OAUTH-RT-02: adds the connected flag without dropping existing query', () => {
    expect(withConnectedFlag('/settings?tab=integrations', 'google')).toBe('/settings?tab=integrations&connected=google')
    expect(withConnectedFlag('/meetings', 'google')).toBe('/meetings?connected=google')
  })
})
