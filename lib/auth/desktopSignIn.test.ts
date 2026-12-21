import { describe, expect, it, vi } from 'vitest'
import {
  buildDesktopHandoffUrl,
  desktopExternalSignIn,
  isDesktopHandoff,
  renderDesktopHandoffPage,
  withDesktopHandoff,
} from './desktopSignIn'

describe('Mac desktop sign-in runs in the browser (DSK-011)', () => {
  it('TC-DSK-AUTH-01: marks the callback URL for a desktop handoff and keeps its query', () => {
    const url = withDesktopHandoff('https://scholarcal.com/auth/callback?returnTo=%2Fdashboard&provider=google')
    const parsed = new URL(url)
    expect(parsed.pathname).toBe('/auth/callback')
    expect(parsed.searchParams.get('returnTo')).toBe('/dashboard')
    expect(parsed.searchParams.get('provider')).toBe('google')
    expect(isDesktopHandoff(parsed.searchParams)).toBe(true)
    expect(isDesktopHandoff(new URLSearchParams('provider=google'))).toBe(false)
  })

  it('TC-DSK-AUTH-02: forwards only the OAuth result to the app link', () => {
    const link = buildDesktopHandoffUrl(new URLSearchParams(
      'code=abc&returnTo=%2Fcalendar&provider=google&handoff=desktop&state=x&evil=1',
    ))
    expect(link).toBe('scholarcal-desktop://auth/callback?code=abc&returnTo=%2Fcalendar&provider=google')
    expect(buildDesktopHandoffUrl(new URLSearchParams('error=access_denied&error_description=Nope')))
      .toBe('scholarcal-desktop://auth/callback?error=access_denied&error_description=Nope')
  })

  it('TC-DSK-AUTH-03: the browser page links to the app and escapes the link', () => {
    const html = renderDesktopHandoffPage('scholarcal-desktop://auth/callback?code=a"b&provider=google', false)
    expect(html).toContain('http-equiv="refresh" content="0;url=scholarcal-desktop://auth/callback?code=a&quot;b&amp;provider=google"')
    expect(html).toContain('Open ScholarCal')
    expect(html).not.toContain('a"b')
    expect(renderDesktopHandoffPage('scholarcal-desktop://auth/callback?error=x', true)).toContain('Sign-in didn’t finish')
  })

  it('TC-DSK-AUTH-04: uses the shell bridge only when the desktop app offers it', async () => {
    expect(desktopExternalSignIn({})).toBeNull()
    expect(desktopExternalSignIn({ scholarcal: { setAppearance: () => {} } })).toBeNull()

    const signInExternally = vi.fn().mockResolvedValue(true)
    const open = desktopExternalSignIn({ scholarcal: { signInExternally } })
    expect(await open!('https://ref.supabase.co/auth/v1/authorize?provider=google')).toBe(true)
    expect(signInExternally).toHaveBeenCalledWith('https://ref.supabase.co/auth/v1/authorize?provider=google')

    const refusing = desktopExternalSignIn({ scholarcal: { signInExternally: vi.fn().mockRejectedValue(new Error('no')) } })
    expect(await refusing!('https://ref.supabase.co/auth/v1/authorize')).toBe(false)
  })
})
