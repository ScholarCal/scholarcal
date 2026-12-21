'use client'

import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Loader2, Wallet } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'

interface WalletConnectProps {
  onConnect?: (address: string, chain: string) => void
  chain?: string
}

declare global {
  interface Window {
    ethereum?: {
      request: (args: { method: string; params?: unknown[] }) => Promise<unknown>
      isMetaMask?: boolean
    }
    solana?: {
      isPhantom?: boolean
      connect: () => Promise<{ publicKey: { toBase58: () => string } }>
    }
  }
}

/**
 * WalletConnect Component
 * Connects to browser wallet providers (MetaMask, Phantom, Coinbase).
 * Persists wallet address via /api/billing/crypto/wallet.
 */
export function WalletConnect({ onConnect, chain = 'ethereum' }: WalletConnectProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [address, setAddress] = useState<string | null>(null)

  const isSolana = chain === 'solana'

  const persistWallet = async (walletAddress: string, walletChain: string) => {
    try {
      await fetch('/api/billing/crypto/wallet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet_address: walletAddress, chain: walletChain }),
      })
    } catch {
      // best-effort — don't block the flow
    }
  }

  const connectEvm = async (walletId: string) => {
    if (!window.ethereum) {
      toast({
        title: 'Wallet Not Found',
        description: 'Please install MetaMask or another EVM wallet extension.',
        variant: 'destructive',
      })
      setConnecting(null)
      return
    }

    try {
      const accounts = (await window.ethereum.request({
        method: 'eth_requestAccounts',
      })) as string[]

      if (!accounts || accounts.length === 0) {
        throw new Error('No accounts returned')
      }

      const addr = accounts[0]
      setAddress(addr)
      await persistWallet(addr, 'ethereum')
      onConnect?.(addr, 'ethereum')
      setIsOpen(false)
    } catch (err) {
      console.error('EVM wallet connection failed:', err)
      toast({
        title: 'Connection Failed',
        description: err instanceof Error ? err.message : 'Could not connect wallet.',
        variant: 'destructive',
      })
    } finally {
      setConnecting(null)
    }
  }

  const connectPhantom = async () => {
    if (!window.solana?.isPhantom) {
      toast({
        title: 'Phantom Not Found',
        description: 'Please install the Phantom wallet extension.',
        variant: 'destructive',
      })
      setConnecting(null)
      return
    }

    try {
      const response = await window.solana.connect()
      const addr = response.publicKey.toBase58()
      setAddress(addr)
      await persistWallet(addr, 'solana')
      onConnect?.(addr, 'solana')
      setIsOpen(false)
    } catch (err) {
      console.error('Phantom wallet connection failed:', err)
      toast({
        title: 'Connection Failed',
        description: err instanceof Error ? err.message : 'Could not connect Phantom.',
        variant: 'destructive',
      })
    } finally {
      setConnecting(null)
    }
  }

  const handleConnect = async (walletId: string) => {
    setConnecting(walletId)
    if (walletId === 'phantom') {
      await connectPhantom()
    } else {
      await connectEvm(walletId)
    }
  }

  if (address) {
    return (
      <Button variant="outline" className="gap-2" onClick={() => setAddress(null)}>
        <Wallet className="h-4 w-4" />
        {address.slice(0, 6)}...{address.slice(-4)}
      </Button>
    )
  }

  return (
    <>
      <Button onClick={() => setIsOpen(true)} className="gap-2">
        <Wallet className="h-4 w-4" />
        Connect Wallet
      </Button>

      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent className="sm:max-w-[360px]">
          <DialogHeader>
            <DialogTitle>Connect Wallet</DialogTitle>
            <DialogDescription>
              {isSolana
                ? 'Connect your Solana wallet to complete payment.'
                : 'Connect your Ethereum wallet to complete payment.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-4">
            {isSolana ? (
              <Button
                variant="outline"
                className="w-full justify-between"
                onClick={() => handleConnect('phantom')}
                disabled={connecting !== null}
              >
                Phantom
                {connecting === 'phantom' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              </Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  className="w-full justify-between"
                  onClick={() => handleConnect('metamask')}
                  disabled={connecting !== null}
                >
                  MetaMask
                  {connecting === 'metamask' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                </Button>

                <Button
                  variant="outline"
                  className="w-full justify-between"
                  onClick={() => handleConnect('coinbase')}
                  disabled={connecting !== null}
                >
                  Coinbase Wallet
                  {connecting === 'coinbase' && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
