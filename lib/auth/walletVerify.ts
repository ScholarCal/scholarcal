/**
 * Server-side verification for Solana wallet sign-in / linking.
 *
 * The client (Phantom) signs a plaintext message containing the nonce we
 * issued and a timestamp; nothing is trusted until the Ed25519 signature is
 * verified against the claimed address. Solana addresses are case-sensitive
 * base58 — never lowercase them before verification.
 */

import nacl from 'tweetnacl'
import bs58 from 'bs58'

export function verifySolanaSignature(input: {
  address: string
  message: string
  signatureHex: string
}): boolean {
  try {
    const publicKey = bs58.decode(input.address)
    if (publicKey.length !== 32) return false

    if (!/^[0-9a-fA-F]+$/.test(input.signatureHex)) return false
    const signature = Uint8Array.from(Buffer.from(input.signatureHex, 'hex'))
    if (signature.length !== nacl.sign.signatureLength) return false

    return nacl.sign.detached.verify(
      new TextEncoder().encode(input.message),
      signature,
      publicKey,
    )
  } catch {
    return false
  }
}

/** Message must carry `Timestamp: <ms>` within maxAgeMs of now (small future skew allowed). */
export function isMessageFresh(
  message: string,
  now: Date = new Date(),
  maxAgeMs: number = 5 * 60_000,
): boolean {
  const match = message.match(/Timestamp:\s*(\d+)/)
  if (!match) return false
  const timestamp = Number(match[1])
  if (!Number.isFinite(timestamp)) return false
  const age = now.getTime() - timestamp
  const FUTURE_SKEW_MS = 60_000
  return age <= maxAgeMs && age >= -FUTURE_SKEW_MS
}

/** Message must carry `Nonce: <value>` matching the nonce we issued. */
export function messageIncludesNonce(message: string, nonce: string): boolean {
  if (!nonce) return false
  const match = message.match(/Nonce:\s*(\S+)/)
  return match?.[1] === nonce
}
