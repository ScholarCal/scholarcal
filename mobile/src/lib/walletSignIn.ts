import {
  createPhantomKeys,
  phantomConnectUrl,
  phantomSignMessageUrl,
  readPhantomConnect,
  readPhantomSignature,
  type PhantomKeys,
} from '../../../lib/auth/phantomDeeplink'
import { App } from '@capacitor/app'
import { API_ORIGIN } from './api'
import { supabase } from './auth'

/**
 * WAL-003: wallet sign-in in the iPhone app, in the wallet's own app.
 * Phantom: Phantom's encrypted deeplinks, answered on scholarcal://wallet/phantom/*.
 * MetaMask: MetaMask Connect (MetaMask's own SDK), which deep-links into MetaMask.
 * The server (/api/auth/crypto) writes and verifies the SIWE/SIWS message either way.
 */
const endpoint = () => `${API_ORIGIN}/api/auth/crypto`
const STATE_KEY = 'scholarcal.walletSignIn'
const REDIRECT = 'scholarcal://wallet/phantom/'
const TICKET_MS = 5 * 60_000

interface PhantomState {
  ticket: string
  secret: string
  keys: PhantomKeys
  startedAt: number
  sharedSecret?: string
  session?: string
  message?: string
}

async function call(body: Record<string, unknown>) {
  let response: Response
  try {
    response = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('No connection. Check your internet and try again.')
  }
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'Wallet sign-in failed. Try again.')
  return result
}

/**
 * Capacitor hands URLs outside the app to iOS, which opens the wallet app (or its App Store page),
 * but only while ScholarCal is the active app. A wallet's reply arrives while the app is still
 * becoming active, so wait for that (up to 5 s) before opening the next step.
 */
export async function openWalletApp(url: string, isActive = async () => (await App.getState()).isActive) {
  for (let waited = 0; waited < 5000; waited += 150) {
    if (await isActive().catch(() => true)) break
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  window.location.href = url
}

async function finish(ticket: string, secret: string, message: string, signature: string) {
  const { receipt } = await call({ action: 'verify', ticket, message, signature })
  const { token_hash } = await call({ action: 'finish', ticket, receipt, secret })
  const { error } = await supabase.auth.verifyOtp({ type: 'magiclink', token_hash })
  if (error) throw new Error('Sign-in expired. Try again.')
}

function save(state: PhantomState) {
  localStorage.setItem(STATE_KEY, JSON.stringify(state))
}

function load(): PhantomState | null {
  try {
    const state = JSON.parse(localStorage.getItem(STATE_KEY) || 'null') as PhantomState | null
    return state && Date.now() - state.startedAt < TICKET_MS ? state : null
  } catch {
    return null
  }
}

export function clearWalletSignIn() {
  localStorage.removeItem(STATE_KEY)
}

export async function startPhantomSignIn() {
  const { ticket, secret } = await call({ action: 'begin', chain: 'solana', link: false })
  const keys = createPhantomKeys()
  save({ ticket, secret, keys, startedAt: Date.now() })
  await openWalletApp(phantomConnectUrl({ appUrl: API_ORIGIN, dappPublicKey: keys.publicKey, redirect: `${REDIRECT}connect` }))
}

export function isWalletReturnUrl(url: string) {
  return url.startsWith(REDIRECT)
}

/** Handles Phantom's answer. Connect → ask the server for the message → open Phantom to sign it. */
export async function completeWalletReturn(url: string): Promise<'signing' | 'signed-in'> {
  const state = load()
  try {
    if (!state) throw new Error('That wallet sign-in expired. Start again.')
    const parsed = new URL(url)
    const step = url.slice(REDIRECT.length).split(/[?#]/)[0]
    if (step === 'connect') {
      const connected = readPhantomConnect(parsed.searchParams, state.keys)
      const { message } = await call({ action: 'challenge', ticket: state.ticket, address: connected.address })
      save({ ...state, sharedSecret: connected.sharedSecret, session: connected.session, message })
      await openWalletApp(
        phantomSignMessageUrl({
          dappPublicKey: state.keys.publicKey,
          sharedSecret: connected.sharedSecret,
          session: connected.session,
          message,
          redirect: `${REDIRECT}sign`,
        })
      )
      return 'signing'
    }
    if (step === 'sign' && state.sharedSecret && state.message) {
      const signature = readPhantomSignature(parsed.searchParams, state.sharedSecret)
      clearWalletSignIn()
      await finish(state.ticket, state.secret, state.message, signature)
      return 'signed-in'
    }
    throw new Error('That wallet sign-in expired. Start again.')
  } catch (error) {
    clearWalletSignIn()
    throw error
  }
}

const toHex = (text: string) =>
  '0x' + Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('')

export async function startMetaMaskSignIn() {
  const { ticket, secret } = await call({ action: 'begin', chain: 'ethereum', link: false })
  const { createEVMClient } = await import('@metamask/connect-evm')
  const client = await createEVMClient({
    dapp: { name: 'ScholarCal', url: API_ORIGIN, iconUrl: `${API_ORIGIN}/icon.png` },
    api: { supportedNetworks: { '0x1': 'https://ethereum-rpc.publicnode.com' } },
    mobile: { preferredOpenLink: (link) => void openWalletApp(link), useDeeplink: true },
    analytics: { enabled: false },
  })
  try {
    const { accounts, chainId } = await client.connect({ chainIds: ['0x1'] })
    const address = accounts?.[0]
    if (!address) throw new Error('MetaMask did not share an account.')
    const { message } = await call({ action: 'challenge', ticket, address, chainId: Number(chainId ?? 1) })
    const signature = (await client.getProvider().request({
      method: 'personal_sign',
      params: [toHex(message), address],
    })) as string
    await finish(ticket, secret, message, signature)
  } finally {
    await client.disconnect().catch(() => undefined)
  }
}
