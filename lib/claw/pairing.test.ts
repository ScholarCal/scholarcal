import { describe, expect, it } from 'vitest'
import { generateRegistryJwk } from './registryKeys'
import { issuePairingTicket, verifyPairingTicket } from './pairing'

const proxy = generateRegistryJwk()
const NOW = new Date('2026-07-11T15:00:00.000Z')

const INITIATOR = {
  did: 'did:cdi:scholarcal.com:01HG8ZBU11X7X8DN8O4X6GEYU5',
  agentName: 'kai',
  humanName: 'Ethan',
  proxyOrigin: 'https://scholarcal.com',
}

describe('pairing tickets', () => {
  it('TC-PT-01: issues a short-lived ticket that verifies and carries the initiator profile', async () => {
    const { ticket, expiresAt } = await issuePairingTicket({
      proxyJwk: proxy.jwk,
      kid: 'proxy-key-1',
      issuer: 'https://scholarcal.com',
      initiator: INITIATOR,
      now: NOW,
    })

    expect(new Date(expiresAt).getTime()).toBe(NOW.getTime() + 300_000)

    const claims = await verifyPairingTicket({
      ticket,
      proxyKeys: [{ kid: 'proxy-key-1', x: proxy.jwk.x }],
      now: NOW,
    })
    expect(claims.initiator).toMatchObject({ did: INITIATOR.did, agentName: 'kai' })
  })

  it('TC-PT-02: clamps TTL to the 900-second maximum', async () => {
    const { expiresAt } = await issuePairingTicket({
      proxyJwk: proxy.jwk,
      kid: 'proxy-key-1',
      issuer: 'https://scholarcal.com',
      initiator: INITIATOR,
      ttlSeconds: 4000,
      now: NOW,
    })
    expect(new Date(expiresAt).getTime()).toBe(NOW.getTime() + 900_000)
  })

  it('TC-PT-03: rejects expired tickets', async () => {
    const { ticket } = await issuePairingTicket({
      proxyJwk: proxy.jwk,
      kid: 'proxy-key-1',
      issuer: 'https://scholarcal.com',
      initiator: INITIATOR,
      ttlSeconds: 60,
      now: NOW,
    })

    await expect(
      verifyPairingTicket({
        ticket,
        proxyKeys: [{ kid: 'proxy-key-1', x: proxy.jwk.x }],
        now: new Date(NOW.getTime() + 10 * 60_000),
      }),
    ).rejects.toThrow()
  })
})
