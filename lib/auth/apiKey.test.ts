import { describe, it, expect } from 'vitest'
import { generateApiKey, hashApiKey, requireScope } from './apiKey'

describe('generateApiKey', () => {
  it('returns key with sc- prefix', () => {
    const result = generateApiKey()
    expect(result.key).toMatch(/^sc-[a-f0-9]{48}$/)
  })

  it('returns consistent hash', () => {
    const result = generateApiKey()
    expect(result.keyHash).toBe(hashApiKey(result.key))
  })

  it('returns display prefix', () => {
    const result = generateApiKey()
    expect(result.keyPrefix).toMatch(/^sc-[a-f0-9]{9}\.\.\.$/)
  })

  it('generates unique keys', () => {
    const a = generateApiKey()
    const b = generateApiKey()
    expect(a.key).not.toBe(b.key)
    expect(a.keyHash).not.toBe(b.keyHash)
  })
})

describe('hashApiKey', () => {
  it('returns 64-char hex SHA-256', () => {
    const hash = hashApiKey('sc-test1234')
    expect(hash).toMatch(/^[a-f0-9]{64}$/)
  })

  it('is deterministic', () => {
    const a = hashApiKey('sc-abc')
    const b = hashApiKey('sc-abc')
    expect(a).toBe(b)
  })
})

describe('requireScope', () => {
  it('returns true when scope present', () => {
    expect(requireScope(['agent:read', 'agent:write'], 'agent:read')).toBe(true)
  })

  it('returns false when scope missing', () => {
    expect(requireScope(['agent:read'], 'agent:write')).toBe(false)
  })

  it('wildcard grants all', () => {
    expect(requireScope(['*'], 'agent:write')).toBe(true)
  })
})
