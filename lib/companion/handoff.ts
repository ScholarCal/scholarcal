import { createHash, timingSafeEqual } from 'node:crypto'

/** Desktop-to-companion handoff codes are single-use and live for at most 60 seconds (SEC-010). */
export const HANDOFF_TTL_MS = 60_000

export function hashHandoffValue(value: string) {
  return createHash('sha256').update(value).digest('base64url')
}

export function sameDigest(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
