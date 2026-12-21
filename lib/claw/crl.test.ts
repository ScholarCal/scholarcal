import { describe, expect, it } from 'vitest'
import { generateRegistryJwk } from './registryKeys'
import { buildCrlJwt, verifyCrl } from './crl'

const registry = generateRegistryJwk()
const NOW = new Date('2026-07-11T15:00:00.000Z')

describe('CRL', () => {
  it('TC-CR-01: builds a signed CRL that verifies and lists revocations', async () => {
    const jwt = await buildCrlJwt({
      registryJwk: registry.jwk,
      kid: 'test-key-1',
      issuer: 'https://registry.scholarcal.com',
      revocations: [
        { jti: 'revoked-jti-1', agentDid: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU5', revokedAt: 1760000000 },
      ],
      now: NOW,
    })

    const claims = await verifyCrl({
      jwt,
      registryKeys: [{ kid: 'test-key-1', x: registry.jwk.x }],
      now: NOW,
    })

    expect(claims.revocations).toHaveLength(1)
    expect(claims.revocations[0].jti).toBe('revoked-jti-1')
  })

  it('TC-CR-02: rejects a CRL signed by an unknown key', async () => {
    const jwt = await buildCrlJwt({
      registryJwk: registry.jwk,
      kid: 'test-key-1',
      issuer: 'https://registry.scholarcal.com',
      revocations: [],
      now: NOW,
    })
    const other = generateRegistryJwk()

    await expect(
      verifyCrl({ jwt, registryKeys: [{ kid: 'test-key-1', x: other.jwk.x }], now: NOW }),
    ).rejects.toThrow()
  })
})
