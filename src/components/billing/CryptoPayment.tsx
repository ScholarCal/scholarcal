'use client'

import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/src/components/ui/button'
import { WalletConnect } from './WalletConnect'

type Token = 'SOL' | 'USDC' | 'ETH' | 'BTC'
type PaymentStatus = 'idle' | 'creating' | 'pending' | 'verifying' | 'confirmed' | 'error'

interface CryptoPaymentProps {
  planKey: string
  planName: string
  priceUsd: number
  onPaymentConfirmed?: (tier: string) => void
}

export function CryptoPayment({ planKey, planName, priceUsd, onPaymentConfirmed }: CryptoPaymentProps) {
  const [token, setToken] = useState<Token>('USDC')
  const [status, setStatus] = useState<PaymentStatus>('idle')
  const [paymentData, setPaymentData] = useState<{
    paymentId: string
    paymentUrl: string
    amount: number
    expiresAt: string
  } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [walletAddress, setWalletAddress] = useState<string | null>(null)
  const [pollCount, setPollCount] = useState(0)
  const [txInput, setTxInput] = useState('')

  const tokens: { value: Token; label: string }[] = [
    { value: 'USDC', label: 'USDC' },
    { value: 'SOL', label: 'SOL' },
    { value: 'ETH', label: 'ETH' },
    { value: 'BTC', label: 'BTC' },
  ]

  const createPayment = useCallback(async () => {
    setStatus('creating')
    setError(null)

    try {
      const res = await fetch('/api/billing/crypto/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan_key: planKey, token }),
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to create payment')

      setPaymentData({
        paymentId: data.paymentId,
        paymentUrl: data.paymentUrl,
        amount: data.amount,
        expiresAt: data.expiresAt,
      })
      setStatus('pending')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment creation failed')
      setStatus('error')
    }
  }, [planKey, token])

  const verifyPaymentFn = useCallback(async (txSignature?: string) => {
    if (!paymentData) return

    setStatus('verifying')
    setError(null)

    try {
      const res = await fetch('/api/billing/crypto/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_id: paymentData.paymentId,
          tx_signature: txSignature,
        }),
      })

      const data = await res.json()

      if (data.verified) {
        setStatus('confirmed')
        onPaymentConfirmed?.(data.tier)
      } else {
        setError(data.reason || 'Payment not yet confirmed')
        setStatus('pending')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed')
      setStatus('pending')
    }
  }, [paymentData, onPaymentConfirmed])

  // Auto-poll for Solana payments (reference-based detection)
  useEffect(() => {
    if (status !== 'pending' || (token !== 'SOL' && token !== 'USDC')) return

    const interval = setInterval(() => {
      setPollCount(c => c + 1)
      verifyPaymentFn()
    }, 10000)

    return () => clearInterval(interval)
  }, [status, token, verifyPaymentFn])

  return (
    <div className="space-y-4 rounded-xl border border-border/50 bg-card p-6">
      <div>
        <h3 className="text-lg font-semibold">{planName}</h3>
        <p className="text-sm text-muted-foreground">${priceUsd}/period</p>
      </div>

      <WalletConnect onWalletConnected={(addr) => setWalletAddress(addr)} />

      {/* Token selector */}
      <div className="flex gap-2">
        {tokens.map(t => (
          <button
            key={t.value}
            onClick={() => { setToken(t.value); setPaymentData(null); setStatus('idle'); setError(null) }}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              token === t.value
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border/50 text-muted-foreground hover:border-primary/50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {status === 'idle' && (
        <Button onClick={createPayment} className="w-full">
          Pay with {token}
        </Button>
      )}

      {status === 'creating' && (
        <Button disabled className="w-full">Creating payment...</Button>
      )}

      {status === 'pending' && paymentData && (
        <div className="space-y-3">
          <div className="rounded-lg bg-muted/50 p-4 text-center">
            <p className="text-sm text-muted-foreground mb-1">Send exactly</p>
            <p className="text-2xl font-bold font-mono">{paymentData.amount} {token}</p>
            <p className="text-xs text-muted-foreground mt-2">
              Expires: {new Date(paymentData.expiresAt).toLocaleTimeString()}
            </p>
          </div>

          <Button
            variant="outline"
            className="w-full"
            onClick={() => window.open(paymentData.paymentUrl, '_blank')}
          >
            Open in Wallet
          </Button>

          {/* Manual tx hash input for ETH/BTC */}
          {(token === 'ETH' || token === 'BTC') && (
            <div className="space-y-2">
              <input
                type="text"
                placeholder="Paste transaction hash..."
                value={txInput}
                onChange={(e) => setTxInput(e.target.value)}
                className="w-full rounded-lg border border-border/50 bg-background px-3 py-2 text-sm font-mono"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && txInput.trim()) {
                    verifyPaymentFn(txInput.trim())
                  }
                }}
              />
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => txInput.trim() && verifyPaymentFn(txInput.trim())}
              >
                Verify Transaction
              </Button>
            </div>
          )}

          {(token === 'SOL' || token === 'USDC') && pollCount > 0 && (
            <p className="text-xs text-center text-muted-foreground">
              Checking for payment... ({pollCount})
            </p>
          )}
        </div>
      )}

      {status === 'verifying' && (
        <div className="text-center py-4">
          <p className="text-sm text-muted-foreground">Verifying payment on-chain...</p>
        </div>
      )}

      {status === 'confirmed' && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-4 text-center">
          <p className="text-emerald-500 font-semibold">Payment confirmed!</p>
          <p className="text-sm text-muted-foreground mt-1">Your plan has been upgraded.</p>
        </div>
      )}

      {error && status !== 'confirmed' && (
        <p className="text-xs text-destructive text-center">{error}</p>
      )}
    </div>
  )
}
