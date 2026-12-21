import { getAddress } from 'ethers'
import { generateNonce, SiweMessage } from 'siwe'
import bs58 from 'bs58'
import { verifySolanaSignature } from './walletVerify'

export type Chain = 'ethereum' | 'solana'

export function challenge(origin: string, chain: Chain, raw: string, owner: string | null, chainId?: number) {
  const domain = new URL(origin).host
  const issuedAt = new Date().toISOString()
  const expires = new Date(Date.now() + 300000).toISOString()
  const nonce = generateNonce()
  const statement =
    (owner ? 'Link this wallet for sign-in to ScholarCal account ' + owner : 'Sign in to ScholarCal') +
    '. This does not move funds or approve any transaction.'
  if (chain === 'ethereum') {
    if (!Number.isSafeInteger(chainId) || Number(chainId) < 1) throw Error('Invalid chain')
    const address = getAddress(raw)
    const message = new SiweMessage({
      address,
      domain,
      uri: origin,
      statement,
      version: '1',
      chainId,
      nonce,
      issuedAt,
      expirationTime: expires,
    }).prepareMessage()
    return { chain, address: address.toLowerCase(), origin, message, expires, nonce }
  }
  if (chain !== 'solana' || raw.length > 44 || bs58.decode(raw).length !== 32) throw Error('Invalid address')
  const message = `${domain} wants you to sign in with your Solana account:\n${raw}\n\n${statement}\n\nURI: ${origin}\nVersion: 1\nNonce: ${nonce}\nIssued At: ${issuedAt}\nExpiration Time: ${expires}`
  return { chain, address: raw, origin, message, expires, nonce }
}

export async function validProof(
  c: ReturnType<typeof challenge>,
  origin: string,
  message: string,
  signature: string,
  now = Date.now()
) {
  if (
    c.origin !== origin ||
    c.message !== message ||
    !(Date.parse(c.expires) > now) ||
    typeof signature !== 'string' ||
    signature.length > 200
  )
    return false
  if (c.chain === 'solana')
    return verifySolanaSignature({ address: c.address, message, signatureHex: signature })
  const siwe = new SiweMessage(message)
  const result = await siwe.verify(
    { signature, nonce: c.nonce, domain: new URL(origin).host },
    { suppressExceptions: true }
  )
  return result.success && siwe.address.toLowerCase() === c.address
}
