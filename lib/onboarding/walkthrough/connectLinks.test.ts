import { describe, expect, it } from 'vitest'
import { INTRO_RETURN_PATH, SCHEDULE_OAUTH_PROVIDERS, scheduleSourcesConnected } from './connectLinks'
import { sanitizeReturnTo } from '@/lib/integrations/oauthReturnTo'

describe('intro connect links (ONB-007, ONB-008)', () => {
  it('TC-WT-26: Google returns into the app shell, never the marketing page', () => {
    const google = SCHEDULE_OAUTH_PROVIDERS.find((provider) => provider.id === 'google')!
    const url = new URL(google.href, 'https://scholarcal.com')
    expect(url.pathname).toBe('/api/integrations/google/connect')
    expect(url.searchParams.get('scope')).toBe('mail')
    expect(url.searchParams.get('return_to')).toBe('/dashboard')
    expect(sanitizeReturnTo(url.searchParams.get('return_to'))).toBe(INTRO_RETURN_PATH)
    expect(INTRO_RETURN_PATH).not.toBe('/')
  })

  it('TC-WT-27: Continue unlocks once any one of Google, Outlook or Canvas is connected', () => {
    expect(scheduleSourcesConnected([], false)).toEqual({ google: false, microsoft: false, canvas: false })
    expect(scheduleSourcesConnected([{ provider: 'microsoft', status: 'active' }], false).microsoft).toBe(true)
    expect(scheduleSourcesConnected([{ provider: 'google', status: 'revoked' }], false).google).toBe(false)
    expect(scheduleSourcesConnected([], true).canvas).toBe(true)
    expect(scheduleSourcesConnected([{ provider: 'canvas', status: 'active' }], false).canvas).toBe(true)
  })
})
