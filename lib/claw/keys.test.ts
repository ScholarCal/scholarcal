import { describe, expect, it } from 'vitest'
import { generateClawKeypair, signBytes, verifyBytes } from './keys'

describe('claw keys (Ed25519)', () => {
  it('TC-CK-01: generates base64url keys of the right size', () => {
    const keypair = generateClawKeypair()
    expect(Buffer.from(keypair.publicKey, 'base64url')).toHaveLength(32)
    expect(Buffer.from(keypair.privateKey, 'base64url')).toHaveLength(32)
  })

  it('TC-CK-02: sign/verify round-trips', () => {
    const keypair = generateClawKeypair()
    const data = new TextEncoder().encode('CLAW-PROOF-V1\nPOST\n/hooks/agent\n1708531200\nnonce\nhash')

    const signature = signBytes(data, keypair)

    expect(Buffer.from(signature, 'base64url')).toHaveLength(64)
    expect(verifyBytes(data, signature, keypair.publicKey)).toBe(true)
  })

  it('TC-CK-03: rejects tampered data and wrong keys', () => {
    const keypair = generateClawKeypair()
    const other = generateClawKeypair()
    const data = new TextEncoder().encode('payload')
    const signature = signBytes(data, keypair)

    expect(verifyBytes(new TextEncoder().encode('payload!'), signature, keypair.publicKey)).toBe(false)
    expect(verifyBytes(data, signature, other.publicKey)).toBe(false)
  })

  it('TC-CK-04: verify never throws on malformed input', () => {
    const keypair = generateClawKeypair()
    const data = new TextEncoder().encode('payload')

    expect(verifyBytes(data, 'not-base64url-!!!', keypair.publicKey)).toBe(false)
    expect(verifyBytes(data, signBytes(data, keypair), 'short')).toBe(false)
  })
})
