import { describe, expect, it } from 'vitest'
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import { verifySolanaSignature, isMessageFresh, messageIncludesNonce } from './walletVerify'

function makeSignedMessage(text: string) {
  const keypair = nacl.sign.keyPair()
  const address = bs58.encode(keypair.publicKey)
  const signature = nacl.sign.detached(new TextEncoder().encode(text), keypair.secretKey)
  const signatureHex = Buffer.from(signature).toString('hex')
  return { address, signatureHex, keypair }
}

describe('verifySolanaSignature', () => {
  const MESSAGE = 'Sign in to ScholarCal\nNonce: abc123\nTimestamp: 1760000000000'

  it('TC-WV-01: accepts a valid signature from the address owner', () => {
    const { address, signatureHex } = makeSignedMessage(MESSAGE)
    expect(verifySolanaSignature({ address, message: MESSAGE, signatureHex })).toBe(true)
  })

  it('TC-WV-02: rejects a tampered message', () => {
    const { address, signatureHex } = makeSignedMessage(MESSAGE)
    expect(
      verifySolanaSignature({ address, message: MESSAGE + ' tampered', signatureHex }),
    ).toBe(false)
  })

  it('TC-WV-03: rejects a signature from a different wallet', () => {
    const { signatureHex } = makeSignedMessage(MESSAGE)
    const other = nacl.sign.keyPair()
    expect(
      verifySolanaSignature({
        address: bs58.encode(other.publicKey),
        message: MESSAGE,
        signatureHex,
      }),
    ).toBe(false)
  })

  it('TC-WV-04: rejects malformed signature hex and malformed addresses', () => {
    const { address } = makeSignedMessage(MESSAGE)
    expect(verifySolanaSignature({ address, message: MESSAGE, signatureHex: 'zz-not-hex' })).toBe(false)
    expect(
      verifySolanaSignature({ address: 'not-base58-0OIl', message: MESSAGE, signatureHex: 'aa' }),
    ).toBe(false)
  })

  it('TC-WV-05: is case-sensitive about the address (base58)', () => {
    const { address, signatureHex } = makeSignedMessage(MESSAGE)
    const mangled = address.toLowerCase()
    if (mangled !== address) {
      expect(
        verifySolanaSignature({ address: mangled, message: MESSAGE, signatureHex }),
      ).toBe(false)
    }
  })
})

describe('isMessageFresh', () => {
  const NOW = new Date('2026-07-10T12:00:00Z')

  it('TC-WV-06: accepts a timestamp within the max age', () => {
    const message = `Sign in\nTimestamp: ${NOW.getTime() - 60_000}`
    expect(isMessageFresh(message, NOW, 5 * 60_000)).toBe(true)
  })

  it('TC-WV-07: rejects a stale timestamp', () => {
    const message = `Sign in\nTimestamp: ${NOW.getTime() - 10 * 60_000}`
    expect(isMessageFresh(message, NOW, 5 * 60_000)).toBe(false)
  })

  it('TC-WV-08: rejects a future timestamp beyond clock skew', () => {
    const message = `Sign in\nTimestamp: ${NOW.getTime() + 10 * 60_000}`
    expect(isMessageFresh(message, NOW, 5 * 60_000)).toBe(false)
  })

  it('TC-WV-09: rejects messages without a timestamp', () => {
    expect(isMessageFresh('Sign in to ScholarCal', NOW, 5 * 60_000)).toBe(false)
  })
})

describe('messageIncludesNonce', () => {
  it('TC-WV-10: matches the issued nonce', () => {
    expect(messageIncludesNonce('Sign in\nNonce: abc123\nTimestamp: 1', 'abc123')).toBe(true)
  })

  it('TC-WV-11: rejects a missing or different nonce', () => {
    expect(messageIncludesNonce('Sign in\nNonce: other\nTimestamp: 1', 'abc123')).toBe(false)
    expect(messageIncludesNonce('Sign in\nTimestamp: 1', 'abc123')).toBe(false)
    expect(messageIncludesNonce('Sign in\nNonce: abc123', '')).toBe(false)
  })
})
