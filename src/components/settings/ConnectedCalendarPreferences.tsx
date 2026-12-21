'use client'

import { useCallback, useEffect, useState } from 'react'
import { CalendarCheck2, Loader2 } from 'lucide-react'

type ConnectedCalendar = {
  id: string
  name: string
  provider: string
  writable: boolean
  syncEnabled: boolean
  isWriteDefault: boolean
  useForAvailability: boolean
}

export function ConnectedCalendarPreferences() {
  const [calendars, setCalendars] = useState<ConnectedCalendar[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/unified/calendars', { credentials: 'include' })
      if (!response.ok) throw new Error('Could not load connected calendars')
      const body = await response.json()
      setCalendars((body.calendars ?? []).filter((calendar: ConnectedCalendar) => (
        calendar.provider === 'google' || calendar.provider === 'microsoft' || calendar.provider === 'caldav'
      )))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load connected calendars')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const update = async (calendar: ConnectedCalendar, field: 'is_write_default' | 'use_for_availability', value: boolean) => {
    setSaving(`${calendar.id}:${field}`)
    setError(null)
    try {
      const response = await fetch(`/api/integrations/calendars/${calendar.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: value }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error ?? 'Calendar setting could not be saved')
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Calendar setting could not be saved')
    } finally {
      setSaving(null)
    }
  }

  if (loading) {
    return <div className="rounded-lg border p-4 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading calendar preferences…</div>
  }
  if (calendars.length === 0) return null

  return (
    <div className="rounded-lg border p-4 space-y-4">
      <div className="flex items-start gap-3">
        <CalendarCheck2 className="h-5 w-5 mt-0.5 text-primary" />
        <div>
          <p className="text-sm font-medium">Calendar write and availability preferences</p>
          <p className="text-xs text-muted-foreground mt-1">
            Use “Post ScholarCal events here” to choose which connected calendars receive new ScholarCal events. Availability checks read busy windows only; another user or agent never receives your event details.
          </p>
        </div>
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <div className="divide-y">
        {calendars.map((calendar) => (
          <div key={calendar.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">{calendar.name}</p>
              <p className="text-xs text-muted-foreground capitalize">{calendar.provider}{calendar.syncEnabled ? '' : ' · disabled for sync and scheduling'}</p>
            </div>
            <div className="flex flex-wrap gap-4 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={calendar.isWriteDefault}
                  disabled={!calendar.syncEnabled || !calendar.writable || saving !== null}
                  onChange={(event) => void update(calendar, 'is_write_default', event.target.checked)}
                />
                Post ScholarCal events here
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={calendar.useForAvailability}
                  disabled={!calendar.syncEnabled || saving !== null}
                  onChange={(event) => void update(calendar, 'use_for_availability', event.target.checked)}
                />
                Check availability
              </label>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
