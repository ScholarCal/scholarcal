import { expect, it } from 'vitest'
import { Wallet } from 'ethers'
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import { challenge, validProof } from './walletChallenge'

const origin = 'https://scholarcal.com'
it('WAL-001 verifies the exact SIWE message, origin and deadline', async () => {
  const wallet = Wallet.createRandom()
  const c = challenge(origin, 'ethereum', wallet.address, null, 1)
  expect(c.address).toBe(wallet.address.toLowerCase())
  const signature = await wallet.signMessage(c.message)
  expect(await validProof(c, origin, c.message, signature)).toBe(true)
  expect(await validProof(c, origin, c.message + ' ', signature)).toBe(false)
  expect(await validProof(c, 'https://www.scholarcal.com', c.message, signature)).toBe(false)
  expect(await validProof(c, origin, c.message, signature, Date.now() + 301000)).toBe(false)
})
it('WAL-002 keeps Solana case and binds the link owner', async () => {
  const key = nacl.sign.keyPair()
  const address = bs58.encode(key.publicKey)
  const c = challenge(origin, 'solana', address, 'owner')
  expect(c.address).toBe(address)
  expect(c.message).toContain('owner')
  const sig = Buffer.from(nacl.sign.detached(new TextEncoder().encode(c.message), key.secretKey)).toString(
    'hex'
  )
  expect(await validProof(c, origin, c.message, sig)).toBe(true)
  expect(await validProof(c, origin, c.message, '00')).toBe(false)
})

it('exposes wallet sign-in and owner linking, including desktop browser completion', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (path: string) => readFileSync(path, 'utf8')
  expect(read('app/auth/signin/page.tsx')).toContain('<WalletAuth buttonClassName=')
  expect(read('src/components/settings/AccountSettings.tsx')).toContain('<WalletAuth link />')
  expect(read('electron/preload.js')).toContain("ipcRenderer.invoke('wallet:open'")
  expect(read('electron/main.js')).toContain("shell.openExternal(origin + '/auth/wallet#'")
  expect(read('app/auth/wallet/page.tsx')).toContain('<WalletAuth handoff')
  const ui = read('src/components/crypto/WalletAuth.tsx')
  for (const method of ['personal_sign', 'signMessage', 'verifyOtp', 'Sign in with', 'Ethereum', 'Solana'])
    expect(ui).toContain(method)
})
