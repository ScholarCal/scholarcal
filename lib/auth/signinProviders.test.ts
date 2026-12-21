import { describe, it, expect } from 'vitest'
import { getOAuthProviderAuthorizationOptions, getSignInProviders } from './signinProviders'

describe('getSignInProviders', () => {
  const providers = getSignInProviders()

  it('offers Google first, enabled', () => {
    expect(providers[0]).toMatchObject({ id: 'google', enabled: true, comingSoon: false })
  })

  it('offers Microsoft (azure), enabled', () => {
    const microsoft = providers.find((p) => p.id === 'azure')
    expect(microsoft).toMatchObject({ enabled: true, comingSoon: false })
    expect(microsoft?.label.toLowerCase()).toContain('microsoft')
  })

  it('offers Apple as an enabled provider', () => {
    const apple = providers.find((p) => p.id === 'apple')
    expect(apple).toMatchObject({ enabled: true, comingSoon: false })
  })

  it('offers GitHub as an enabled provider', () => {
    const github = providers.find((p) => p.id === 'github')
    expect(github).toMatchObject({ enabled: true, comingSoon: false })
    expect(github?.label.toLowerCase()).toContain('github')
  })

  it('keeps wallet signatures separate from the OAuth registry', () => {
    const ids = providers.map((p) => p.id.toLowerCase())
    const labels = providers.map((p) => p.label.toLowerCase())
    for (const banned of ['metamask', 'phantom', 'wallet', 'solana', 'ethereum']) {
      expect(ids.some((id) => id.includes(banned))).toBe(false)
      expect(labels.some((label) => label.includes(banned))).toBe(false)
    }
  })

  it('orders providers Google, Microsoft, Apple, GitHub', () => {
    expect(providers.map((p) => p.id)).toEqual(['google', 'azure', 'apple', 'github'])
  })
})

describe('getOAuthProviderAuthorizationOptions', () => {
  it('keeps Google calendar-consent parameters', () => {
    expect(getOAuthProviderAuthorizationOptions('google')).toEqual({
      queryParams: { access_type: 'offline', prompt: 'consent' },
    })
  })

  it('requests email from Microsoft', () => {
    expect(getOAuthProviderAuthorizationOptions('azure')).toEqual({ scopes: 'email' })
  })

  it('uses provider defaults for Apple and GitHub authentication', () => {
    expect(getOAuthProviderAuthorizationOptions('apple')).toEqual({})
    expect(getOAuthProviderAuthorizationOptions('github')).toEqual({})
  })
})
