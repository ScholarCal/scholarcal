/**
 * Ed25519 agent identity keys (Clawdentity protocol, RFC 8032).
 *
 * Keys are represented as base64url (no padding): 32-byte public key `x`,
 * 32-byte private seed `d` — matching JWK OKP/Ed25519 (RFC 8037), which is
 * also the wire format inside AIT `cnf` claims. Ed25519 is the only
 * supported algorithm by construction.
 */

import { createPrivateKey, createPublicKey, sign, verify } from 'crypto'

export type ClawKeypair = {
  /** base64url 32-byte Ed25519 public key (JWK `x`) */
  publicKey: string
  /** base64url 32-byte Ed25519 private seed (JWK `d`) */
  privateKey: string
}

export function generateClawKeypair(): ClawKeypair {
  const { generateKeyPairSync } = require('crypto') as typeof import('crypto')
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const publicJwk = publicKey.export({ format: 'jwk' }) as { x: string }
  const privateJwk = privateKey.export({ format: 'jwk' }) as { d: string }
  return { publicKey: publicJwk.x, privateKey: privateJwk.d }
}

export function signBytes(data: Uint8Array, keypair: ClawKeypair): string {
  const key = createPrivateKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: keypair.publicKey, d: keypair.privateKey },
    format: 'jwk',
  })
  return sign(null, Buffer.from(data), key).toString('base64url')
}

export function verifyBytes(
  data: Uint8Array,
  signatureB64u: string,
  publicKeyB64u: string,
): boolean {
  try {
    const signature = Buffer.from(signatureB64u, 'base64url')
    if (signature.length !== 64) return false
    if (Buffer.from(publicKeyB64u, 'base64url').length !== 32) return false
    const key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: publicKeyB64u },
      format: 'jwk',
    })
    return verify(null, Buffer.from(data), key, signature)
  } catch {
    return false
  }
}
