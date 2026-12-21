import { describe, expect, it } from 'vitest'
import { decryptGoogleAgentToken, encryptGoogleAgentToken, hasGoogleAgentTokenKey } from './tokenCrypto'

// SEC-002: the agent grant's Google tokens are stored encrypted, never as plain text.

const ENV = { GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: 'test-token-key' }

describe('agent token encryption', () => {
  it('round-trips a token and never stores it in the clear', () => {
    const sealed = encryptGoogleAgentToken('ya29.secret-token', ENV)
    expect(sealed.startsWith('gat1.')).toBe(true)
    expect(sealed).not.toContain('secret-token')
    expect(decryptGoogleAgentToken(sealed, ENV)).toBe('ya29.secret-token')
  })

  it('uses a fresh nonce each time', () => {
    expect(encryptGoogleAgentToken('same', ENV)).not.toBe(encryptGoogleAgentToken('same', ENV))
  })

  it('refuses a token sealed under another key or changed at rest', () => {
    const sealed = encryptGoogleAgentToken('ya29.secret-token', ENV)
    expect(() => decryptGoogleAgentToken(sealed, { GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: 'other-key' })).toThrow()
    const [prefix, iv, tag, body] = sealed.split('.')
    const flipped = Buffer.from(body, 'base64url')
    flipped[0] ^= 1
    expect(() => decryptGoogleAgentToken([prefix, iv, tag, flipped.toString('base64url')].join('.'), ENV)).toThrow()
    expect(() => decryptGoogleAgentToken('ya29.plain-token', ENV)).toThrow('Invalid encrypted Google agent token')
  })

  it('needs the key to be set', () => {
    expect(hasGoogleAgentTokenKey({})).toBe(false)
    expect(hasGoogleAgentTokenKey({ GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY: '  ' })).toBe(false)
    expect(hasGoogleAgentTokenKey(ENV)).toBe(true)
    expect(() => encryptGoogleAgentToken('x', {})).toThrow('GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY is not configured')
  })
})
