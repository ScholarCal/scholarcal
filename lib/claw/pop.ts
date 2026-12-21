/**
 * Proof-of-possession verification (Clawdentity §HTTP signing).
 * Verifies the X-Claw-Proof signature over the canonical request against
 * the public key from the AIT's cnf claim. Nonce uniqueness is the
 * caller's responsibility (it needs a persistent store).
 */

import { buildCanonicalRequest, sha256Base64url } from './canonical'
import { verifyBytes } from './keys'

export const DEFAULT_MAX_SKEW_SECONDS = 300

export type PopResult = { ok: true } | { ok: false; error: PopError }
export type PopError =
  | 'MALFORMED_HEADERS'
  | 'TIMESTAMP_SKEW'
  | 'BODY_HASH_MISMATCH'
  | 'INVALID_SIGNATURE'

export function verifyPop(input: {
  method: string
  pathWithQuery: string
  timestamp: string | null
  nonce: string | null
  bodySha256Header: string | null
  proof: string | null
  rawBody: string
  agentPublicKey: string
  now?: Date
  maxSkewSeconds?: number
}): PopResult {
  const { timestamp, nonce, bodySha256Header, proof } = input
  if (!timestamp || !nonce || !bodySha256Header || !proof) {
    return { ok: false, error: 'MALFORMED_HEADERS' }
  }

  const timestampSeconds = Number(timestamp)
  if (!Number.isInteger(timestampSeconds)) {
    return { ok: false, error: 'MALFORMED_HEADERS' }
  }

  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000)
  const maxSkew = input.maxSkewSeconds ?? DEFAULT_MAX_SKEW_SECONDS
  if (Math.abs(nowSeconds - timestampSeconds) > maxSkew) {
    return { ok: false, error: 'TIMESTAMP_SKEW' }
  }

  const actualBodyHash = sha256Base64url(input.rawBody)
  if (actualBodyHash !== bodySha256Header) {
    return { ok: false, error: 'BODY_HASH_MISMATCH' }
  }

  const canonical = buildCanonicalRequest({
    method: input.method,
    pathWithQuery: input.pathWithQuery,
    timestamp: timestampSeconds,
    nonce,
    bodySha256: actualBodyHash,
  })

  if (!verifyBytes(new TextEncoder().encode(canonical), proof, input.agentPublicKey)) {
    return { ok: false, error: 'INVALID_SIGNATURE' }
  }

  return { ok: true }
}
