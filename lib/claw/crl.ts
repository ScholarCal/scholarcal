/**
 * Certificate Revocation List (Clawdentity §Revocation): a signed JWT
 * (typ CRL) listing revoked AIT jtis, published by the registry.
 */

import { SignJWT, jwtVerify, importJWK, decodeProtectedHeader } from 'jose'
import { ulid } from 'ulid'
import type { RegistryJwk } from './registryKeys'

export type CrlRevocation = {
  jti: string
  agentDid: string
  reason?: string
  revokedAt: number
}

export type CrlClaims = {
  iss: string
  jti: string
  iat: number
  exp: number
  revocations: CrlRevocation[]
}

const DEFAULT_CRL_TTL_SECONDS = 15 * 60

export async function buildCrlJwt(input: {
  registryJwk: RegistryJwk
  kid: string
  issuer: string
  revocations: CrlRevocation[]
  ttlSeconds?: number
  now?: Date
}): Promise<string> {
  const now = Math.floor((input.now ?? new Date()).getTime() / 1000)
  const key = await importJWK(input.registryJwk, 'EdDSA')

  return new SignJWT({ revocations: input.revocations })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'CRL', kid: input.kid })
    .setIssuer(input.issuer)
    .setIssuedAt(now)
    .setExpirationTime(now + (input.ttlSeconds ?? DEFAULT_CRL_TTL_SECONDS))
    .setJti(ulid())
    .sign(key)
}

export async function verifyCrl(input: {
  jwt: string
  registryKeys: Array<{ kid: string; x: string }>
  now?: Date
}): Promise<CrlClaims> {
  const header = decodeProtectedHeader(input.jwt)
  if (header.typ !== 'CRL' || header.alg !== 'EdDSA') {
    throw new Error('Not a CRL token')
  }
  const registryKey = input.registryKeys.find((key) => key.kid === header.kid)
  if (!registryKey) throw new Error(`Unknown registry key: ${header.kid}`)

  const key = await importJWK({ kty: 'OKP', crv: 'Ed25519', x: registryKey.x }, 'EdDSA')
  const { payload } = await jwtVerify(input.jwt, key, {
    algorithms: ['EdDSA'],
    typ: 'CRL',
    currentDate: input.now,
  })
  return payload as unknown as CrlClaims
}
