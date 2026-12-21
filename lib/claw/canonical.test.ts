import { describe, expect, it } from 'vitest'
import { buildCanonicalRequest, sha256Base64url } from './canonical'

describe('canonical request (CLAW-PROOF-V1)', () => {
  it('TC-CC-01: chains the six fields with newlines per spec', () => {
    const canonical = buildCanonicalRequest({
      method: 'post',
      pathWithQuery: '/hooks/agent',
      timestamp: 1708531200,
      nonce: '01HG8ZBU11X7X8DN8O4X6GEYU5',
      bodySha256: '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU',
    })

    expect(canonical).toBe(
      'CLAW-PROOF-V1\nPOST\n/hooks/agent\n1708531200\n01HG8ZBU11X7X8DN8O4X6GEYU5\n47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU',
    )
  })

  it('TC-CC-02: sha256Base64url matches the RFC test vector for the empty body', () => {
    // SHA-256("") = 47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU (base64url)
    expect(sha256Base64url('')).toBe('47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU')
  })

  it('TC-CC-03: hashes JSON bodies deterministically', () => {
    const body = JSON.stringify({ hello: 'world' })
    expect(sha256Base64url(body)).toBe(sha256Base64url(body))
    expect(sha256Base64url(body)).not.toBe(sha256Base64url(body + ' '))
  })
})
