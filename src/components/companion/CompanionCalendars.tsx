'use client'

import React, { useEffect, useState } from 'react'
import type { CompanionCalendar } from '../../../lib/companion/calendars'

/** Pure: the unticked calendars after toggling one (null = all shown). */
export function toggleCalendar(hidden: string[] | null, id: string, on: boolean): string[] | null {
  const next = on ? (hidden ?? []).filter((key) => key !== id) : [...new Set([...(hidden ?? []), id])]
  return next.length ? next : null
}

/** CMP-014: Settings → Calendars… the calendars the companion reminds about and shows. */
export function CompanionCalendars({ onSaved, onDone }: { onSaved: (hidden: string[] | null) => void; onDone: () => void }) {
  const [calendars, setCalendars] = useState<CompanionCalendar[] | null>(null)
  const [hidden, setHidden] = useState<string[] | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/companion/calendars', { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error()
        const data = await res.json()
        setCalendars(data.calendars ?? [])
        setHidden(Array.isArray(data.hidden) && data.hidden.length ? data.hidden : null)
      })
      .catch(() => { if (!controller.signal.aborted) setNote('Could not load your calendars.') })
    return () => controller.abort()
  }, [])

  async function change(id: string, on: boolean) {
    if (!calendars) return
    const previous = hidden
    const next = toggleCalendar(hidden, id, on)
    setHidden(next)
    setNote('')
    const res = await fetch('/api/companion/calendars', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: next }),
    }).catch(() => null)
    if (res?.ok) return onSaved(next)
    setHidden(previous)
    const body = await res?.json().catch(() => null)
    setNote(body?.code === 'MIGRATION_PENDING' ? 'Calendar choice is not available yet.' : 'Could not save. Try again.')
  }

  return <div className="space-y-1.5 px-3 py-2.5 text-[13px]">
    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Calendars the companion uses</p>
    {!calendars && !note && <p className="text-[12px] text-muted-foreground">Loading…</p>}
    <ul className="max-h-56 space-y-1 overflow-y-auto">
      {calendars?.map((calendar) => <li key={calendar.id}>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!hidden?.includes(calendar.id)} onChange={(event) => void change(calendar.id, event.target.checked)} />
          {calendar.color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: calendar.color }} aria-hidden="true" />}
          <span className="truncate">{calendar.name}</span>
          {calendar.provider && <span className="text-[10px] capitalize text-muted-foreground">{calendar.provider}</span>}
        </label>
      </li>)}
    </ul>
    {note && <p role="status" className="text-[11px] text-muted-foreground">{note}</p>}
    <button type="button" className="text-[12px] font-medium text-primary" onClick={onDone}>Done</button>
  </div>
}
