import { describe, expect, it } from 'vitest'
import { hasUnresolvedSignature, resolveEmailSignature } from './signature'

/**
 * On 2026-08-14 a workflow sent this to a real recipient:
 *
 *   Hi Hanna,
 *   Would you like to watch Rick and Morty tonight?
 *
 *   Cool regards,
 *   [Your name]
 *
 * MAIL-013 forbids it. These lock the behaviour down.
 */

const REAL_BODY = 'Hi Hanna,\n\nWould you like to watch Rick and Morty tonight?\n\nCool regards,\n[Your name]'

describe('resolveEmailSignature', () => {
  it('TC-SIG-01: substitutes the sender name', () => {
    expect(resolveEmailSignature(REAL_BODY, 'Ethan Risden'))
      .toBe('Hi Hanna,\n\nWould you like to watch Rick and Morty tonight?\n\nCool regards,\nEthan Risden')
  })

  it('TC-SIG-02: removes the placeholder when no name is known', () => {
    // The old helper returned the body untouched here — which is exactly when
    // the placeholder ships. An unsigned sign-off beats a broken-looking one.
    const result = resolveEmailSignature(REAL_BODY, null)
    expect(hasUnresolvedSignature(result)).toBe(false)
    expect(result).toContain('Cool regards,')
    expect(result).not.toContain('[Your name]')
  })

  it('TC-SIG-03: treats a blank name as no name', () => {
    expect(hasUnresolvedSignature(resolveEmailSignature(REAL_BODY, '   '))).toBe(false)
  })

  it('TC-SIG-04: trims the supplied name', () => {
    expect(resolveEmailSignature('Bye,\n[Your name]', '  Ethan  ')).toBe('Bye,\nEthan')
  })

  it('TC-SIG-05: matches the spellings a model actually emits', () => {
    for (const variant of ['[Your name]', '[your name]', '[YOUR NAME]', '[ Your Name ]']) {
      expect(resolveEmailSignature(`Bye,\n${variant}`, 'Ethan')).toBe('Bye,\nEthan')
    }
  })

  it('TC-SIG-06: replaces every occurrence, not just the first', () => {
    const body = '[Your name] here.\n\nBye,\n[Your name]'
    expect(hasUnresolvedSignature(resolveEmailSignature(body, 'Ethan'))).toBe(false)
  })

  it('TC-SIG-07: leaves a body without a placeholder alone', () => {
    const body = 'Hi Hanna,\n\nSee you at 9.\n\nEthan'
    expect(resolveEmailSignature(body, 'Ethan')).toBe(body)
  })

  it('TC-SIG-08: tolerates an empty body', () => {
    expect(resolveEmailSignature('', 'Ethan')).toBe('')
  })
})

describe('hasUnresolvedSignature', () => {
  it('TC-SIG-09: detects a placeholder regardless of previous calls', () => {
    // The regex is global, so a retained lastIndex would make alternate calls
    // return false and let a placeholder through.
    expect(hasUnresolvedSignature(REAL_BODY)).toBe(true)
    expect(hasUnresolvedSignature(REAL_BODY)).toBe(true)
  })

  it('TC-SIG-10: is false for clean and empty bodies', () => {
    expect(hasUnresolvedSignature('Bye,\nEthan')).toBe(false)
    expect(hasUnresolvedSignature(null)).toBe(false)
  })
})

// ── resolveSenderNameForUser ─────────────────────────────────────────────────

import { resolveSenderNameForUser } from './signature'

describe('resolveSenderNameForUser', () => {
  const USER_ID = 'user-ethan'
  const authUser = { id: USER_ID, email: 'owner@example.com', user_metadata: { full_name: 'King' } }

  it('TC-SIG-11: reads the name from a service-role client', async () => {
    const supabase = {
      auth: { admin: { getUserById: async () => ({ data: { user: authUser } }) } },
    }
    expect(await resolveSenderNameForUser(supabase, USER_ID)).toBe('King')
  })

  it('TC-SIG-12: falls back to the signed-in user', async () => {
    const supabase = { auth: { getUser: async () => ({ data: { user: authUser } }) } }
    expect(await resolveSenderNameForUser(supabase, USER_ID)).toBe('King')
  })

  it('TC-SIG-13: ignores a session belonging to somebody else', async () => {
    // A background worker could hold any session; signing as the wrong person
    // is worse than not signing.
    const supabase = {
      auth: { getUser: async () => ({ data: { user: { ...authUser, id: 'someone-else' } } }) },
    }
    expect(await resolveSenderNameForUser(supabase, USER_ID)).toBeNull()
  })

  it('TC-SIG-14: survives a client with no auth surface at all', async () => {
    // This is what broke it: the resolver queried a `profiles` table that does
    // not exist, threw, and silently stripped the sign-off from a real email.
    expect(await resolveSenderNameForUser({ from: () => { throw new Error('no such table') } }, USER_ID))
      .toBeNull()
    expect(await resolveSenderNameForUser(null, USER_ID)).toBeNull()
  })

  it('TC-SIG-15: a throwing lookup does not propagate', async () => {
    const supabase = { auth: { getUser: async () => { throw new Error('network') } } }
    await expect(resolveSenderNameForUser(supabase, USER_ID)).resolves.toBeNull()
  })
})
