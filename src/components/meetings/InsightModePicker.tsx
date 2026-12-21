'use client'

import { useEffect, useState } from 'react'
import { insightModes, isInsightMode, type InsightMode } from '@/lib/meetings/insightModes'

const key = 'scholarcal.liveInsightMode'
export function useInsightMode() {
  const [mode, setMode] = useState<InsightMode>('meeting')
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key)
      if (isInsightMode(saved)) setMode(saved)
    } catch {}
  }, [])
  function choose(value: InsightMode) {
    setMode(value)
    try { localStorage.setItem(key, value) } catch {}
  }
  return { mode, choose }
}

export function InsightModePicker({ mode, choose }: ReturnType<typeof useInsightMode>) {
  return <label className="flex items-center gap-2 text-sm">Insight mode
    <select className="rounded border bg-background px-2 py-1 capitalize" value={mode}
      onChange={e => { if (isInsightMode(e.target.value)) choose(e.target.value) }}>
      {insightModes.map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
    </select>
  </label>
}
