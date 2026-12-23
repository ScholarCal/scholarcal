import { describe, expect, it } from 'vitest'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import {
  createPhantomKeys,
  phantomConnectUrl,
  phantomSignMessageUrl,
  readPhantomConnect,
  readPhantomSignature,
} from './phantomDeeplink'
import { verifySolanaSignature } from './walletVerify'

// Plays Phantom's side of the documented protocol.
function phantom(dappPublicKey: string) {
  const box = nacl.box.keyPair()
  const wallet = nacl.sign.keyPair()
  const shared = nacl.box.before(bs58.decode(dappPublicKey), box.secretKey)
  const seal = (body: object) => {
    const nonce = nacl.randomBytes(24)
    const data = nacl.box.after(new TextEncoder().encode(JSON.stringify(body)), nonce, shared)
    return { nonce: bs58.encode(nonce), data: bs58.encode(data) }
  }
  return {
    address: bs58.encode(wallet.publicKey),
    connect: () =>
      new URLSearchParams({
        phantom_encryption_public_key: bs58.encode(box.publicKey),
        ...seal({ public_key: bs58.encode(wallet.publicKey), session: 'phantom-session' }),
      }),
    sign(url: string) {
      const q = new URL(url).searchParams
      const opened = nacl.box.open.after(bs58.decode(q.get('payload')!), bs58.decode(q.get('nonce')!), shared)!
      const body = JSON.parse(new TextDecoder().decode(opened))
      expect(body.session).toBe('phantom-session')
      expect(body.display).toBe('utf8')
      const signature = nacl.sign.detached(bs58.decode(body.message), wallet.secretKey)
      return new URLSearchParams(seal({ signature: bs58.encode(signature) }))
    },
  }
}

describe('WAL-003 Phantom deeplinks', () => {
  it('TC-WAL-003-02: connects and signs the exact server message end to end', () => {
    const keys = createPhantomKeys()
    const url = new URL(
      phantomConnectUrl({ appUrl: 'https://scholarcal.com', dappPublicKey: keys.publicKey, redirect: 'scholarcal://wallet/phantom/connect' })
    )
    expect(url.origin + url.pathname).toBe('https://phantom.app/ul/v1/connect')
    expect(url.searchParams.get('redirect_link')).toBe('scholarcal://wallet/phantom/connect')
    const wallet = phantom(keys.publicKey)
    const connected = readPhantomConnect(wallet.connect(), keys)
    expect(connected.address).toBe(wallet.address)
    const message = 'scholarcal.com wants you to sign in with your Solana account:\n' + wallet.address
    const signUrl = phantomSignMessageUrl({
      dappPublicKey: keys.publicKey,
      sharedSecret: connected.sharedSecret,
      session: connected.session,
      message,
      redirect: 'scholarcal://wallet/phantom/sign',
    })
    const signatureHex = readPhantomSignature(wallet.sign(signUrl), connected.sharedSecret)
    expect(verifySolanaSignature({ address: wallet.address, message, signatureHex })).toBe(true)
  })

  it('TC-WAL-003-03: a cancel, a missing field or a reply sealed for another key fails clearly', () => {
    const keys = createPhantomKeys()
    expect(() => readPhantomConnect(new URLSearchParams({ errorCode: '4001' }), keys)).toThrow('You cancelled in Phantom.')
    expect(() => readPhantomConnect(new URLSearchParams(), keys)).toThrow('did not finish')
    const other = phantom(createPhantomKeys().publicKey)
    expect(() => readPhantomConnect(other.connect(), keys)).toThrow('cannot read')
  })
})
