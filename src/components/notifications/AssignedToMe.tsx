'use client'

import React, { useEffect, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { assignedToMeRows, type AssignedToMeItem } from '@/lib/organizations/assignmentsView'

/**
 * ORG-011: a compact "Assigned to me" list (open assignments, soonest first)
 * shown inside the notifications popover. Renders nothing when there is none.
 */
export function AssignedToMe({ limit = 5 }: { limit?: number }) {
  const [items, setItems] = useState<AssignedToMeItem[]>([])

  useEffect(() => {
    let live = true
    fetch(`/api/assignments?limit=${limit}`, { credentials: 'include', cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (live) setItems(Array.isArray(body?.data) ? body.data : []) })
      .catch(() => { if (live) setItems([]) })
    return () => { live = false }
  }, [limit])

  const rows = assignedToMeRows(items, limit)
  if (rows.length === 0) return null

  return (
    <div className="mb-3 space-y-1" data-testid="assigned-to-me">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
        <ClipboardCheck className="h-3.5 w-3.5" />Assigned to me
      </p>
      {rows.map((row) => (
        <a key={row.id} href={row.href} className="flex items-baseline gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted">
          <span className="min-w-0 flex-1 truncate">{row.title}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground">{row.meta}</span>
        </a>
      ))}
    </div>
  )
}
