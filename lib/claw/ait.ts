/**
 * Agent Identity Tokens (Clawdentity §AIT): EdDSA-signed JWTs issued by the
 * registry, binding an agent DID to its human owner's DID and its Ed25519
 * public key (RFC 7800 cnf claim). EdDSA is the only accepted algorithm;
 * anything else fails verification by construction.
 */

import { SignJWT, jwtVerify, importJWK, decodeProtectedHeader } from 'jose'
import { ulid } from 'ulid'
import type { RegistryJwk } from './registryKeys'

// did:cdi:<registry-host>:<ULID>. Note: the spec's own examples use ids
// outside strict Crockford base32, so we accept 26 uppercase alphanumerics.
const DID_PATTERN = /^did:cdi:[a-z0-9][a-z0-9.-]*:[0-9A-Z]{26}$/

export function isValidDid(did: string): boolean {
  return DID_PATTERN.test(did)
}

export function mintDid(host: string): string {
  return `did:cdi:${host}:${ulid()}`
}

export class AitVerificationError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'INVALID_SIGNATURE'
      | 'INVALID_TYP'
      | 'INVALID_DID'
      | 'EXPIRED'
      | 'REVOKED'
      | 'UNKNOWN_KEY'
      | 'MALFORMED',
  ) {
    super(message)
    this.name = 'AitVerificationError'
  }
}

export type AitClaims = {
  iss: string
  sub: string
  ownerDid: string
  name: string
  framework: string
  cnf: { jwk: { kty: 'OKP'; crv: 'Ed25519'; x: string } }
  iat: number
  nbf: number
  exp: number
  jti: string
}

export async function issueAit(input: {
  registryJwk: RegistryJwk
  kid: string
  issuer: string
  agentDid: string
  ownerDid: string
  name: string
  framework: string
  agentPublicKey: string
  ttlSeconds?: number
  now?: Date
}): Promise<string> {
  if (!isValidDid(input.agentDid)) throw new Error(`Invalid agent DID: ${input.agentDid}`)
  if (!isValidDid(input.ownerDid)) throw new Error(`Invalid owner DID: ${input.ownerDid}`)

  const now = Math.floor((input.now ?? new Date()).getTime() / 1000)
  const ttl = input.ttlSeconds ?? 3600
  const key = await importJWK(input.registryJwk, 'EdDSA')

  return new SignJWT({
    ownerDid: input.ownerDid,
    name: input.name,
    framework: input.framework,
    cnf: { jwk: { kty: 'OKP', crv: 'Ed25519', x: input.agentPublicKey } },
  })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'AIT', kid: input.kid })
    .setIssuer(input.issuer)
    .setSubject(input.agentDid)
    .setIssuedAt(now)
    .setNotBefore(now)
    .setExpirationTime(now + ttl)
    .setJti(ulid())
    .sign(key)
}

export async function verifyAit(input: {
  jwt: string
  registryKeys: Array<{ kid: string; x: string }>
  now?: Date
  clockSkewSeconds?: number
  expectedIssuer?: string
  isRevoked?: (jti: string) => boolean
}): Promise<AitClaims> {
  const now = input.now ?? new Date()
  const skew = input.clockSkewSeconds ?? 300

  let header
  try {
    header = decodeProtectedHeader(input.jwt)
  } catch {
    throw new AitVerificationError('Malformed token', 'MALFORMED')
  }
  if (header.typ !== 'AIT' || header.alg !== 'EdDSA') {
    throw new AitVerificationError('Wrong typ or alg', 'INVALID_TYP')
  }

  const registryKey = input.registryKeys.find((key) => key.kid === header.kid)
  if (!registryKey) {
    throw new AitVerificationError(`Unknown registry key: ${header.kid}`, 'UNKNOWN_KEY')
  }

  let payload: AitClaims
  try {
    const key = await importJWK({ kty: 'OKP', crv: 'Ed25519', x: registryKey.x }, 'EdDSA')
    const result = await jwtVerify(input.jwt, key, {
      algorithms: ['EdDSA'],
      typ: 'AIT',
      issuer: input.expectedIssuer,
      currentDate: now,
      clockTolerance: skew,
    })
    payload = result.payload as unknown as AitClaims
  } catch (error) {
    if (error instanceof AitVerificationError) throw error
    const message = error instanceof Error ? error.message : 'verification failed'
    throw new AitVerificationError(
      message,
      /exp|timestamp|expired/i.test(message) ? 'EXPIRED' : 'INVALID_SIGNATURE',
    )
  }

  if (!isValidDid(payload.sub) || !isValidDid(payload.ownerDid)) {
    throw new AitVerificationError('Invalid DID in claims', 'INVALID_DID')
  }
  if (payload.cnf?.jwk?.kty !== 'OKP' || payload.cnf?.jwk?.crv !== 'Ed25519' || !payload.cnf?.jwk?.x) {
    throw new AitVerificationError('Missing or malformed cnf claim', 'MALFORMED')
  }
  if (input.isRevoked?.(payload.jti)) {
    throw new AitVerificationError(`Token ${payload.jti} is revoked`, 'REVOKED')
  }

  return payload
}
