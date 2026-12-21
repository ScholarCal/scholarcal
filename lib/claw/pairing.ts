/**
 * Pairing tickets (Clawdentity §Trust Establishment): short-lived
 * proxy-signed JWTs exchanged out-of-band (QR / message / copy-paste) so
 * two humans approve their agents talking. Default TTL 300s, hard max 900s.
 */

import { SignJWT, jwtVerify, importJWK, decodeProtectedHeader } from 'jose'
import { ulid } from 'ulid'
import type { RegistryJwk } from './registryKeys'

export type PeerProfile = {
  did: string
  agentName: string
  humanName: string
  proxyOrigin?: string
  contactEmail?: string
}

export type PairingTicketClaims = {
  iss: string
  jti: string
  iat: number
  exp: number
  initiator: PeerProfile
}

const DEFAULT_TTL_SECONDS = 300
const MAX_TTL_SECONDS = 900

export async function issuePairingTicket(input: {
  proxyJwk: RegistryJwk
  kid: string
  issuer: string
  initiator: PeerProfile
  ttlSeconds?: number
  now?: Date
}): Promise<{ ticket: string; expiresAt: string }> {
  const now = Math.floor((input.now ?? new Date()).getTime() / 1000)
  const ttl = Math.min(input.ttlSeconds ?? DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS)
  const exp = now + ttl
  const key = await importJWK(input.proxyJwk, 'EdDSA')

  const ticket = await new SignJWT({ initiator: input.initiator })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'PAIR-TICKET', kid: input.kid })
    .setIssuer(input.issuer)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .setJti(ulid())
    .sign(key)

  return { ticket, expiresAt: new Date(exp * 1000).toISOString() }
}

export async function verifyPairingTicket(input: {
  ticket: string
  proxyKeys: Array<{ kid: string; x: string }>
  now?: Date
}): Promise<PairingTicketClaims> {
  const header = decodeProtectedHeader(input.ticket)
  if (header.typ !== 'PAIR-TICKET' || header.alg !== 'EdDSA') {
    throw new Error('Not a pairing ticket')
  }
  const proxyKey = input.proxyKeys.find((key) => key.kid === header.kid)
  if (!proxyKey) throw new Error(`Unknown proxy key: ${header.kid}`)

  const key = await importJWK({ kty: 'OKP', crv: 'Ed25519', x: proxyKey.x }, 'EdDSA')
  const { payload } = await jwtVerify(input.ticket, key, {
    algorithms: ['EdDSA'],
    typ: 'PAIR-TICKET',
    currentDate: input.now,
  })

  const claims = payload as unknown as PairingTicketClaims
  if (!claims.initiator?.did) throw new Error('Ticket missing initiator profile')
  return claims
}
