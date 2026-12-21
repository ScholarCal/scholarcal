import { describe, expect, it } from 'vitest'
import { calendarFeedUrl, pairingUrl } from './pairingLink'

describe('pairingUrl', () => {
  it('TC-PAIR-1: builds a link another device can actually open', () => {
    // Inside the app window.location.origin is capacitor://localhost, which is
    // meaningless on the phone doing the scanning.
    const url = pairingUrl('abc123')
    expect(url).toMatch(/^https:\/\//)
    expect(url).not.toContain('capacitor://')
    expect(url).not.toContain('localhost')
    expect(url.endsWith('/pair/abc123')).toBe(true)
  })

  it('TC-PAIR-2: the path matches the declared universal-link pattern', () => {
    // /pair/* is what lib/native/siteAssociations.ts registers; a different
    // shape here would open Safari instead of the app.
    expect(new URL(pairingUrl('xyz')).pathname).toBe('/pair/xyz')
  })
})

describe('calendarFeedUrl', () => {
  it('TC-PAIR-3: is an address Apple Calendar can actually fetch', () => {
    const url = calendarFeedUrl('11111111-2222-3333-4444-555555555555')
    expect(url).toMatch(/^https:\/\//)
    expect(url).not.toContain('capacitor://')
    expect(url).toContain('/api/calendar/ical?token=')
  })

  it('TC-PAIR-4: no token means no link, rather than a broken one', () => {
    expect(calendarFeedUrl(null)).toBeNull()
    expect(calendarFeedUrl(undefined)).toBeNull()
    expect(calendarFeedUrl('')).toBeNull()
  })
})
