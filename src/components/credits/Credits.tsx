'use client'

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Coins } from 'lucide-react'
import type { CreditOperationKind, CreditTariffUnit } from '@/lib/credits/tariffs'

export type KeyUsage = {
  id: string
  label: string
  prefix: string
  spent: number
  held: number
  active: boolean
  cap: number | null
}

export type Usage = {
  live: boolean
  unlimited: boolean
  balance: number | null
  grant: number | null
  remaining: number | null
  reset: string
  holds: readonly { quoted_max_credits: number }[]
  rates: Partial<Record<CreditOperationKind, { price: number; unit: CreditTariffUnit }>>
  keys: readonly KeyUsage[]
  activity: readonly {
    id: string
    kind: CreditOperationKind
    origin: 'app' | 'connected_agent'
    label: string | null
    status: string
    credits: number
    time: string
  }[]
}

export const CreditsContext = createContext<{ data: Usage | null; refresh: () => void }>({
  data: null, refresh: () => {},
})
export const useCredits = () => useContext(CreditsContext)

export function CreditsProvider({ owner, children }: { owner?: string; children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<{ owner: string; data: Usage } | null>(null)
  const data = snapshot?.owner === owner ? snapshot?.data ?? null : null
  const current = useRef<AbortController | null>(null)
  const refresh = useCallback(async () => {
    if (!owner) return
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    try {
      const res = await fetch('/api/credits', { signal: controller.signal, cache: 'no-store' })
      const result: Usage | null = res.ok ? await res.json() : null
      if (!controller.signal.aborted) setSnapshot(result ? { owner, data: result } : null)
    } catch {
      if (!controller.signal.aborted) setSnapshot(null)
    }
  }, [owner])

  useEffect(() => {
    void refresh()
    return () => current.current?.abort()
  }, [refresh])
  const visible = !!data
  useEffect(() => {
    if (!visible) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 60000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [visible, refresh])

  return <CreditsContext.Provider value={{ data, refresh }}>{children}</CreditsContext.Provider>
}

export function credits(n: number) {
  return `${n.toLocaleString()} ${n === 1 ? 'credit' : 'credits'}`
}

export function CreditPill({ onNavigate }: { onNavigate?: () => void }) {
  const { data, refresh } = useCredits()
  if (!data) return null
  return (
    <Link href="/settings?tab=credits" onClick={() => { refresh(); onNavigate?.() }}
      className="mx-3 my-1 inline-flex w-fit items-center gap-2 rounded-full border bg-muted/50 px-3 py-1.5 text-xs font-medium tabular-nums hover:bg-muted">
      <Coins className="h-3.5 w-3.5 text-primary" aria-hidden />
      {data.unlimited ? 'Unlimited credits' : credits(data.balance ?? 0)}
    </Link>
  )
}

export function CreditHint({ kind, label }: { kind: CreditOperationKind; label?: string }) {
  const { data } = useCredits()
  const rate = data?.rates[kind]
  if (!data?.live || rate == null) return null
  const unit = rate.unit === 'started_audio_minute' ? '/min' : rate.unit === 'video_up_to_30_min' ? '/video' : ''
  return <span className="text-xs font-normal text-muted-foreground">{label && label + ' '}≈ {credits(rate.price)}{unit}</span>
}
