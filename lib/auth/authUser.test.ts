import { describe, expect, it } from 'vitest'
import {
  getMissingDisplayNamePatch,
  hasLinkedProviderIdentity,
  resolveUserDisplayName,
  resolveUserGreetingName,
} from './authUser'

describe('resolveUserGreetingName', () => {
  it('uses the first name when a full name is set', () => {
    expect(resolveUserGreetingName({ user_metadata: { full_name: 'I Risden' } })).toBe('I')
  })

  it('uses a single-word name as-is', () => {
    expect(resolveUserGreetingName({ user_metadata: { full_name: 'Ethan' } })).toBe('Ethan')
  })

  it('never greets someone with their raw email address', () => {
    // The dashboard used to print user.email verbatim.
    const greeting = resolveUserGreetingName({ email: 'jordanlee@gmail.com' })
    expect(greeting).toBe('Jordanlee')
    expect(greeting).not.toContain('@')
  })

  it('tolerates surrounding whitespace in a stored name', () => {
    expect(resolveUserGreetingName({ user_metadata: { full_name: '  Hanna Lee ' } })).toBe('Hanna')
  })

  it('falls back to something addressable when nothing is known', () => {
    // "Welcome back, ScholarCal!" would be worse than using no name at all.
    expect(resolveUserGreetingName({})).toBe('there')
  })
})

describe('resolveUserDisplayName', () => {
  it('prefers an explicit full name', () => {
    expect(resolveUserDisplayName({
      email: 'ada@example.com',
      user_metadata: { full_name: 'Ada Lovelace', user_name: 'ada' },
    })).toBe('Ada Lovelace')
  })

  it('uses the GitHub username when no full name is present', () => {
    expect(resolveUserDisplayName({
      email: 'octocat@github.example',
      user_metadata: { user_name: 'octocat' },
    })).toBe('octocat')
  })

  it('turns a normal email local part into a readable fallback', () => {
    expect(resolveUserDisplayName({ email: 'jane.doe+school@example.com' })).toBe('Jane Doe')
  })

  it('does not expose an Apple private-relay local part as a name', () => {
    expect(resolveUserDisplayName({ email: 'abc123@privaterelay.appleid.com' })).toBe('ScholarCal User')
  })

  it('falls back safely when both name and email are absent', () => {
    expect(resolveUserDisplayName({})).toBe('ScholarCal User')
  })
})

describe('getMissingDisplayNamePatch', () => {
  it('does not overwrite provider-supplied metadata', () => {
    expect(getMissingDisplayNamePatch({ user_metadata: { name: 'Grace Hopper' } })).toBeNull()
  })

  it('creates consistent name fields for providers such as Apple OAuth', () => {
    expect(getMissingDisplayNamePatch({ email: 'grace.hopper@example.com', user_metadata: {} })).toEqual({
      full_name: 'Grace Hopper',
      name: 'Grace Hopper',
      display_name: 'Grace Hopper',
    })
  })
})

describe('hasLinkedProviderIdentity', () => {
  const user = {
    identities: [
      { provider: 'google' },
      { provider: 'apple' },
      { provider: 'github' },
    ],
  }

  it('confirms Apple and GitHub identities returned after OAuth exchange', () => {
    expect(hasLinkedProviderIdentity(user, 'apple')).toBe(true)
    expect(hasLinkedProviderIdentity(user, 'github')).toBe(true)
  })

  it('does not report an identity that is absent', () => {
    expect(hasLinkedProviderIdentity(user, 'azure')).toBe(false)
    expect(hasLinkedProviderIdentity({}, 'github')).toBe(false)
  })
})
