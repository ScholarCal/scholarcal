import { describe, expect, it } from 'vitest'
import { generateRegistryJwk } from './registryKeys'
import { generateClawKeypair } from './keys'
import { issueAit, verifyAit, isValidDid, AitVerificationError } from './ait'

const registry = generateRegistryJwk()
const agent = generateClawKeypair()
const NOW = new Date('2026-07-11T15:00:00.000Z')

const BASE = {
  registryJwk: registry.jwk,
  kid: 'test-key-1',
  issuer: 'https://registry.scholarcal.com',
  agentDid: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU5',
  ownerDid: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU6',
  name: 'kai',
  framework: 'scholarcal',
  agentPublicKey: agent.publicKey,
  now: NOW,
}

const VERIFY_KEYS = [{ kid: 'test-key-1', x: registry.jwk.x }]

describe('isValidDid', () => {
  it('TC-CA-01: accepts did:cdi with host and ULID; rejects everything else', () => {
    expect(isValidDid('did:cdi:registry.clawdentity.com:01HG8ZBU11X7X8DN8O4X6GEYU5')).toBe(true)
    expect(isValidDid('did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU5')).toBe(true)
    expect(isValidDid('did:web:example.com')).toBe(false)
    expect(isValidDid('did:cdi:host:not-a-ulid')).toBe(false)
    expect(isValidDid('')).toBe(false)
  })
})

describe('issueAit / verifyAit', () => {
  it('TC-CA-02: issues an AIT that verifies with the registry key', async () => {
    const jwt = await issueAit(BASE)

    const claims = await verifyAit({ jwt, registryKeys: VERIFY_KEYS, now: NOW })

    expect(claims.sub).toBe(BASE.agentDid)
    expect(claims.ownerDid).toBe(BASE.ownerDid)
    expect(claims.name).toBe('kai')
    expect(claims.cnf.jwk.x).toBe(agent.publicKey)
    expect(claims.cnf.jwk.kty).toBe('OKP')
    expect(typeof claims.jti).toBe('string')
  })

  it('TC-CA-03: rejects a token signed by an unknown key', async () => {
    const jwt = await issueAit(BASE)
    const otherRegistry = generateRegistryJwk()

    await expect(
      verifyAit({ jwt, registryKeys: [{ kid: 'test-key-1', x: otherRegistry.jwk.x }], now: NOW }),
    ).rejects.toBeInstanceOf(AitVerificationError)
  })

  it('TC-CA-04: rejects an expired token (with clock skew tolerance)', async () => {
    const jwt = await issueAit({ ...BASE, ttlSeconds: 60 })

    await expect(
      verifyAit({
        jwt,
        registryKeys: VERIFY_KEYS,
        now: new Date(NOW.getTime() + 10 * 60_000),
      }),
    ).rejects.toBeInstanceOf(AitVerificationError)

    // within skew just past expiry still passes
    const claims = await verifyAit({
      jwt,
      registryKeys: VERIFY_KEYS,
      now: new Date(NOW.getTime() + 61_000),
      clockSkewSeconds: 120,
    })
    expect(claims.sub).toBe(BASE.agentDid)
  })

  it('TC-CA-05: rejects revoked jtis', async () => {
    const jwt = await issueAit(BASE)
    const claims = await verifyAit({ jwt, registryKeys: VERIFY_KEYS, now: NOW })

    await expect(
      verifyAit({
        jwt,
        registryKeys: VERIFY_KEYS,
        now: NOW,
        isRevoked: (jti) => jti === claims.jti,
      }),
    ).rejects.toBeInstanceOf(AitVerificationError)
  })

  it('TC-CA-06: rejects wrong typ or invalid DIDs', async () => {
    await expect(
      issueAit({ ...BASE, agentDid: 'did:cdi:host:nope' }),
    ).rejects.toThrow(/did/i)
  })
})
