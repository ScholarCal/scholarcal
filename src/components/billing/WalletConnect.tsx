'use client'

import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'

type Chain = 'solana' | 'ethereum'

type WalletState = {
  address: string | null
  chain: Chain | null
  connected: boolean
}

interface WalletConnectProps {
  onWalletConnected?: (address: string, chain: Chain) => void
}

export function WalletConnect({ onWalletConnected }: WalletConnectProps) {
  const [wallet, setWallet] = useState<WalletState>({ address: null, chain: null, connected: false })
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connectPhantom = useCallback(async () => {
    setConnecting(true)
    setError(null)
    try {
      const provider = (window as any).solana
      if (!provider?.isPhantom) {
        setError('Phantom wallet not found. Install it from phantom.app')
        return
      }

      const response = await provider.connect()
      const address = response.publicKey.toString()

      await fetch('/api/billing/crypto/wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: address, chain: 'solana' }),
      })

      setWallet({ address, chain: 'solana', connected: true })
      onWalletConnected?.(address, 'solana')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect Phantom')
    } finally {
      setConnecting(false)
    }
  }, [onWalletConnected])

  const connectMetaMask = useCallback(async () => {
    setConnecting(true)
    setError(null)
    try {
      const ethereum = (window as any).ethereum
      if (!ethereum?.isMetaMask) {
        setError('MetaMask not found. Install it from metamask.io')
        return
      }

      const accounts = await ethereum.request({ method: 'eth_requestAccounts' })
      const address = accounts[0]

      await fetch('/api/billing/crypto/wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: address, chain: 'ethereum' }),
      })

      setWallet({ address, chain: 'ethereum', connected: true })
      onWalletConnected?.(address, 'ethereum')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect MetaMask')
    } finally {
      setConnecting(false)
    }
  }, [onWalletConnected])

  const disconnect = useCallback(() => {
    setWallet({ address: null, chain: null, connected: false })
    setError(null)
  }, [])

  if (wallet.connected && wallet.address) {
    const shortAddr = `${wallet.address.slice(0, 6)}...${wallet.address.slice(-4)}`
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border/50 bg-muted/30 px-4 py-3">
        <div className="flex-1">
          <p className="text-sm font-medium">
            {wallet.chain === 'solana' ? 'Phantom' : 'MetaMask'} Connected
          </p>
          <p className="text-xs text-muted-foreground font-mono">{shortAddr}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={disconnect}>
          Disconnect
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Connect your wallet to pay with crypto</p>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={connectPhantom}
          disabled={connecting}
          className="flex-1"
        >
          {connecting ? 'Connecting...' : 'Phantom (SOL)'}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={connectMetaMask}
          disabled={connecting}
          className="flex-1"
        >
          {connecting ? 'Connecting...' : 'MetaMask (ETH)'}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
