'use client'

import { useState, useEffect } from 'react'

export type ChatPanelState = 'expanded' | 'peek' | 'collapsed'

const STORAGE_KEY = 'scholarcal.chat.panelState'

function getDefault(): ChatPanelState {
  // Server-side: default to expanded (hydration will fix on client)
  if (typeof window === 'undefined') return 'expanded'
  // Mobile (<768px): default collapsed
  if (window.innerWidth < 768) return 'collapsed'
  return 'expanded'
}

export function useChatPanelState() {
  const [panelState, setPanelStateRaw] = useState<ChatPanelState>('expanded')
  const [hydrated, setHydrated] = useState(false)

  // Rehydrate from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as ChatPanelState | null
      if (stored === 'expanded' || stored === 'peek' || stored === 'collapsed') {
        setPanelStateRaw(stored)
      } else {
        setPanelStateRaw(getDefault())
      }
    } catch {
      setPanelStateRaw(getDefault())
    }
    setHydrated(true)
  }, [])

  const setPanelState = (next: ChatPanelState) => {
    setPanelStateRaw(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch { /* ignore quota errors */ }
  }

  const toggle = () => {
    setPanelState(panelState === 'expanded' ? 'collapsed' : 'expanded')
  }

  return { panelState, setPanelState, toggle, hydrated }
}
