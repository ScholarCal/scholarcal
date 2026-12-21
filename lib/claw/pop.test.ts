import { describe, expect, it } from 'vitest'
import { generateClawKeypair, signBytes } from './keys'
import { buildCanonicalRequest, sha256Base64url } from './canonical'
import { verifyPop } from './pop'

const agent = generateClawKeypair()
const NOW = new Date('2026-07-11T15:00:00.000Z')
const nowSeconds = Math.floor(NOW.getTime() / 1000)

function signedRequest(overrides: Partial<{
  method: string
  pathWithQuery: string
  timestamp: number
  nonce: string
  body: string
}> = {}) {
  const method = overrides.method ?? 'POST'
  const pathWithQuery = overrides.pathWithQuery ?? '/api/claw/hooks/agent'
  const timestamp = overrides.timestamp ?? nowSeconds
  const nonce = overrides.nonce ?? '01HG8ZBU11X7X8DN8O4X6GEYU5'
  const body = overrides.body ?? JSON.stringify({ hello: 'world' })
  const bodySha256 = sha256Base64url(body)
  const canonical = buildCanonicalRequest({ method, pathWithQuery, timestamp, nonce, bodySha256 })
  const proof = signBytes(new TextEncoder().encode(canonical), agent)
  return { method, pathWithQuery, timestamp, nonce, body, bodySha256, proof }
}

describe('verifyPop', () => {
  it('TC-CP-01: accepts a correctly signed request', () => {
    const req = signedRequest()
    const result = verifyPop({
      method: req.method,
      pathWithQuery: req.pathWithQuery,
      timestamp: String(req.timestamp),
      nonce: req.nonce,
      bodySha256Header: req.bodySha256,
      proof: req.proof,
      rawBody: req.body,
      agentPublicKey: agent.publicKey,
      now: NOW,
    })
    expect(result).toEqual({ ok: true })
  })

  it('TC-CP-02: rejects stale and future timestamps beyond skew', () => {
    const stale = signedRequest({ timestamp: nowSeconds - 600 })
    expect(
      verifyPop({
        method: stale.method,
        pathWithQuery: stale.pathWithQuery,
        timestamp: String(stale.timestamp),
        nonce: stale.nonce,
        bodySha256Header: stale.bodySha256,
        proof: stale.proof,
        rawBody: stale.body,
        agentPublicKey: agent.publicKey,
        now: NOW,
      }),
    ).toEqual({ ok: false, error: 'TIMESTAMP_SKEW' })
  })

  it('TC-CP-03: rejects a body that does not match the signed hash', () => {
    const req = signedRequest()
    expect(
      verifyPop({
        method: req.method,
        pathWithQuery: req.pathWithQuery,
        timestamp: String(req.timestamp),
        nonce: req.nonce,
        bodySha256Header: req.bodySha256,
        proof: req.proof,
        rawBody: '{"hello":"tampered"}',
        agentPublicKey: agent.publicKey,
        now: NOW,
      }),
    ).toEqual({ ok: false, error: 'BODY_HASH_MISMATCH' })
  })

  it('TC-CP-04: rejects signatures from a different key', () => {
    const req = signedRequest()
    const other = generateClawKeypair()
    expect(
      verifyPop({
        method: req.method,
        pathWithQuery: req.pathWithQuery,
        timestamp: String(req.timestamp),
        nonce: req.nonce,
        bodySha256Header: req.bodySha256,
        proof: req.proof,
        rawBody: req.body,
        agentPublicKey: other.publicKey,
        now: NOW,
      }),
    ).toEqual({ ok: false, error: 'INVALID_SIGNATURE' })
  })

  it('TC-CP-05: rejects signatures over a different method or path', () => {
    const req = signedRequest({ method: 'POST', pathWithQuery: '/api/claw/hooks/agent' })
    expect(
      verifyPop({
        method: 'DELETE',
        pathWithQuery: req.pathWithQuery,
        timestamp: String(req.timestamp),
        nonce: req.nonce,
        bodySha256Header: req.bodySha256,
        proof: req.proof,
        rawBody: req.body,
        agentPublicKey: agent.publicKey,
        now: NOW,
      }),
    ).toEqual({ ok: false, error: 'INVALID_SIGNATURE' })
  })

  it('TC-CP-06: rejects missing or malformed header values', () => {
    const req = signedRequest()
    expect(
      verifyPop({
        method: req.method,
        pathWithQuery: req.pathWithQuery,
        timestamp: 'not-a-number',
        nonce: req.nonce,
        bodySha256Header: req.bodySha256,
        proof: req.proof,
        rawBody: req.body,
        agentPublicKey: agent.publicKey,
        now: NOW,
      }),
    ).toEqual({ ok: false, error: 'MALFORMED_HEADERS' })
  })
})
