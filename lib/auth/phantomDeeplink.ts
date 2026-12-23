import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * WAL-003: Phantom's native deeplink protocol (https://docs.phantom.com/phantom-deeplinks).
 * The app opens Phantom with a one-time X25519 public key; Phantom answers on our
 * `scholarcal://` redirect with an encrypted payload only the app's key can open.
 * Pure helpers, so the iPhone app and its tests share them.
 */
export const PHANTOM_BASE = 'https://phantom.app/ul/v1'

export interface PhantomKeys {
  publicKey: string
  secretKey: string
}

export function createPhantomKeys(): PhantomKeys {
  const pair = nacl.box.keyPair()
  return { publicKey: bs58.encode(pair.publicKey), secretKey: bs58.encode(pair.secretKey) }
}

export function phantomConnectUrl(input: { appUrl: string; dappPublicKey: string; redirect: string }) {
  const params = new URLSearchParams({
    app_url: input.appUrl,
    dapp_encryption_public_key: input.dappPublicKey,
    redirect_link: input.redirect,
    cluster: 'mainnet-beta',
  })
  return `${PHANTOM_BASE}/connect?${params}`
}

export class PhantomError extends Error {}

function failure(params: URLSearchParams) {
  const code = params.get('errorCode')
  if (!code) return null
  // 4001 = the person declined in Phantom.
  return new PhantomError(
    code === '4001' ? 'You cancelled in Phantom.' : params.get('errorMessage') || `Phantom error ${code}.`
  )
}

function open(data: string, nonce: string, sharedSecret: Uint8Array) {
  const opened = nacl.box.open.after(bs58.decode(data), bs58.decode(nonce), sharedSecret)
  if (!opened) throw new PhantomError('Phantom sent a reply this app cannot read. Try again.')
  return JSON.parse(new TextDecoder().decode(opened)) as Record<string, unknown>
}

/** Reads Phantom's connect reply: the wallet address plus the session for the next request. */
export function readPhantomConnect(params: URLSearchParams, keys: PhantomKeys) {
  const error = failure(params)
  if (error) throw error
  const phantomKey = params.get('phantom_encryption_public_key')
  const nonce = params.get('nonce')
  const data = params.get('data')
  if (!phantomKey || !nonce || !data) throw new PhantomError('Phantom did not finish connecting. Try again.')
  const sharedSecret = nacl.box.before(bs58.decode(phantomKey), bs58.decode(keys.secretKey))
  const body = open(data, nonce, sharedSecret)
  if (typeof body.public_key !== 'string' || typeof body.session !== 'string')
    throw new PhantomError('Phantom did not share a wallet address.')
  return { address: body.public_key, session: body.session, sharedSecret: bs58.encode(sharedSecret) }
}

export function phantomSignMessageUrl(input: {
  dappPublicKey: string
  sharedSecret: string
  session: string
  message: string
  redirect: string
}) {
  const nonce = nacl.randomBytes(24)
  const payload = new TextEncoder().encode(
    JSON.stringify({
      message: bs58.encode(new TextEncoder().encode(input.message)),
      session: input.session,
      display: 'utf8',
    })
  )
  const sealed = nacl.box.after(payload, nonce, bs58.decode(input.sharedSecret))
  const params = new URLSearchParams({
    dapp_encryption_public_key: input.dappPublicKey,
    nonce: bs58.encode(nonce),
    redirect_link: input.redirect,
    payload: bs58.encode(sealed),
  })
  return `${PHANTOM_BASE}/signMessage?${params}`
}

/** Reads Phantom's signMessage reply and returns the signature as hex (what the server verifies). */
export function readPhantomSignature(params: URLSearchParams, sharedSecret: string) {
  const error = failure(params)
  if (error) throw error
  const nonce = params.get('nonce')
  const data = params.get('data')
  if (!nonce || !data) throw new PhantomError('Phantom did not return a signature. Try again.')
  const body = open(data, nonce, bs58.decode(sharedSecret))
  if (typeof body.signature !== 'string') throw new PhantomError('Phantom did not return a signature.')
  return Array.from(bs58.decode(body.signature), (b) => b.toString(16).padStart(2, '0')).join('')
}
