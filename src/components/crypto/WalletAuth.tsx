'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { Chain } from '@/lib/auth/walletChallenge'

type Phantom = {
  connect(): Promise<{ publicKey: { toBase58(): string } }>
  signMessage(bytes: Uint8Array, encoding: string): Promise<{ signature: Uint8Array }>
}
type Bridge = { openWallet?: (chain: Chain, ticket: string) => Promise<boolean> }
function providers() {
  const scope = window as Window & { phantom?: { solana?: Phantom }; scholarcal?: Bridge }
  return {
    ethereum: scope.ethereum,
    solana:
      scope.phantom?.solana ?? (scope.solana?.isPhantom ? (scope.solana as unknown as Phantom) : undefined),
    desktop: scope.scholarcal?.openWallet,
  }
}

async function request(body?: Record<string, unknown>) {
  const response = await fetch(
    '/api/auth/crypto',
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' }
  )
  const result = await response.json()
  if (!response.ok) throw Error(result.error || 'Wallet request failed')
  return result
}

async function sign(chain: Chain, ticket: string) {
  const { ethereum, solana } = providers()
  let address: string, chainId: number | undefined
  if (chain === 'ethereum' && ethereum) {
    address = ((await ethereum.request({ method: 'eth_requestAccounts' })) as string[])[0]
    chainId = Number(await ethereum.request({ method: 'eth_chainId' }))
  } else if (chain === 'solana' && solana) {
    address = (await solana.connect()).publicKey.toBase58()
  } else throw Error('Open this page in a browser with the matching wallet installed.')
  const { message } = await request({ action: 'challenge', ticket, address, chainId })
  const bytes = new TextEncoder().encode(message)
  const hex = (value: Uint8Array) => Array.from(value, (b) => b.toString(16).padStart(2, '0')).join('')
  const signature =
    chain === 'ethereum'
      ? await ethereum!.request({ method: 'personal_sign', params: ['0x' + hex(bytes), address] })
      : hex((await solana!.signMessage(bytes, 'utf8')).signature)
  return (await request({ action: 'verify', ticket, message, signature })).receipt as string
}

export function WalletAuth({ link = false, handoff = false }: { link?: boolean; handoff?: boolean }) {
  const [available, setAvailable] = useState<Chain[]>([])
  const [wallets, setWallets] = useState<{ id: string; chain: Chain; wallet_address: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ticket, setTicket] = useState('')
  const [receipt, setReceipt] = useState('')
  const refresh = async () => setWallets((await request()).wallets)
  useEffect(() => {
    const detect = () => {
      const p = providers()
      const [chain, id] = location.hash.slice(1).split('/')
      if (handoff) setTicket(id)
      setAvailable(
        (['ethereum', 'solana'] as const).filter((c) => (handoff ? c === chain : !!(p.desktop || p[c])))
      )
    }
    detect()
    window.addEventListener('ethereum#initialized', detect)
    const timer = setTimeout(detect, 1000)
    if (link) void refresh().catch(() => setError('Could not load linked wallets.'))
    return () => {
      clearTimeout(timer)
      window.removeEventListener('ethereum#initialized', detect)
    }
  }, [link, handoff])
  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Wallet request failed. Try again.')
    } finally {
      setBusy(false)
    }
  }
  async function finish(id: string, code: string) {
    const result = await request({ action: 'finish', ticket: id, receipt: code.trim() })
    setTicket('')
    setReceipt('')
    if (link) {
      await refresh()
      window.dispatchEvent(new Event('wallets-changed'))
      return
    }
    const { error } = await createClient().auth.verifyOtp({
      type: 'magiclink',
      token_hash: result.token_hash,
    })
    if (error) throw Error('Sign-in expired. Try again.')
  }
  async function start(chain: Chain) {
    if (handoff) {
      setReceipt(await sign(chain, ticket))
      return
    }
    const { ticket: id } = await request({ action: 'begin', chain, link })
    const { desktop } = providers()
    if (desktop) {
      if (!(await desktop(chain, id))) throw Error('Could not open your browser.')
      setTicket(id)
      setReceipt('')
      return
    }
    await finish(id, await sign(chain, id))
  }
  const button =
    'w-full rounded-xl border border-current/20 py-2.5 text-sm font-medium hover:bg-gray-500/10 disabled:opacity-50'
  return (
    <>
      {link && <h3 className="font-semibold">Linked wallets</h3>}
      {wallets.map((w) => (
        <div key={w.id} className="flex gap-3 items-center text-sm">
          <span className="break-all">
            {w.chain} · {w.wallet_address}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await request({ action: 'unlink', id: w.id })
                await refresh()
                window.dispatchEvent(new Event('wallets-changed'))
              })
            }
          >
            Unlink
          </button>
        </div>
      ))}
      {link && !available.length && (
        <p className="text-sm">Open Settings in a browser with MetaMask or Phantom to link a wallet.</p>
      )}
      {!(handoff && receipt) &&
        available.map((chain) => (
          <button
            className={button}
            type="button"
            key={chain}
            disabled={busy}
            onClick={() => run(() => start(chain))}
          >
            {handoff ? 'Continue with' : link ? 'Link wallet with' : 'Sign in with'}{' '}
            {chain === 'ethereum' ? 'Ethereum' : 'Solana'} wallet
          </button>
        ))}
      {handoff && receipt && (
        <>
          <p>Paste this code only in the ScholarCal app that you opened. Never share it.</p>
          <code className="break-all select-all">{receipt}</code>
          <button className={button} onClick={() => run(() => navigator.clipboard.writeText(receipt))}>
            Copy code
          </button>
        </>
      )}
      {!handoff && ticket && (
        <>
          <input
            aria-label="Wallet code"
            className="w-full rounded border bg-transparent p-2"
            placeholder="Paste code from your browser"
            value={receipt}
            onChange={(e) => setReceipt(e.target.value)}
          />
          <button
            className={button}
            disabled={busy || !receipt}
            type="button"
            onClick={() => run(() => finish(ticket, receipt))}
          >
            Finish {link ? 'linking' : 'sign-in'}
          </button>
        </>
      )}
      {busy && <p role="status">Checking wallet…</p>}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
    </>
  )
}
