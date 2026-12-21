/**
 * Registry/proxy signing keys. ScholarCal acts as both the Clawdentity
 * registry (issues AITs, publishes CRL) and the proxy (signs pairing
 * tickets) for its users. The signing key is an Ed25519 JWK loaded from
 * env; `generateRegistryJwk()` mints one for setup:
 *
 *   node -e "console.log(JSON.stringify(require('./lib/claw/registryKeys').generateRegistryJwk().jwk))"
 */

import { generateKeyPairSync } from 'crypto'

export type RegistryJwk = {
  kty: 'OKP'
  crv: 'Ed25519'
  x: string
  d: string
}

export function generateRegistryJwk(): { jwk: RegistryJwk } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pub = publicKey.export({ format: 'jwk' }) as { x: string }
  const priv = privateKey.export({ format: 'jwk' }) as { d: string }
  return { jwk: { kty: 'OKP', crv: 'Ed25519', x: pub.x, d: priv.d } }
}

export type RegistryConfig = {
  jwk: RegistryJwk
  kid: string
  issuer: string
  host: string
}

/** Throws when CLAW_REGISTRY_PRIVATE_JWK is unset — Claw routes return 503. */
export function getRegistryConfig(): RegistryConfig {
  const raw = process.env.CLAW_REGISTRY_PRIVATE_JWK
  if (!raw) {
    throw new Error('CLAW_REGISTRY_PRIVATE_JWK is not configured')
  }
  let jwk: RegistryJwk
  try {
    jwk = JSON.parse(raw)
  } catch {
    throw new Error('CLAW_REGISTRY_PRIVATE_JWK is not valid JSON')
  }
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || !jwk.x || !jwk.d) {
    throw new Error('CLAW_REGISTRY_PRIVATE_JWK must be an OKP/Ed25519 private JWK')
  }
  const host = process.env.CLAW_REGISTRY_HOST ?? 'scholarcal.com'
  return {
    jwk,
    kid: process.env.CLAW_REGISTRY_KID ?? 'scholarcal-reg-1',
    issuer: process.env.CLAW_REGISTRY_ISSUER ?? `https://${host}`,
    host,
  }
}
