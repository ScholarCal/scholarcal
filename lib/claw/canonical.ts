/**
 * CLAW-PROOF-V1 canonical request construction (Clawdentity §HTTP signing).
 * Six newline-chained fields: version, uppercase method, path+query,
 * Unix-seconds timestamp, nonce, base64url SHA-256 body hash.
 */

import { createHash } from 'crypto'

export const CLAW_PROOF_VERSION = 'CLAW-PROOF-V1'

export function sha256Base64url(body: string | Uint8Array): string {
  return createHash('sha256').update(body).digest('base64url')
}

export function buildCanonicalRequest(input: {
  method: string
  pathWithQuery: string
  timestamp: number
  nonce: string
  bodySha256: string
}): string {
  return [
    CLAW_PROOF_VERSION,
    input.method.toUpperCase(),
    input.pathWithQuery,
    String(input.timestamp),
    input.nonce,
    input.bodySha256,
  ].join('\n')
}
