'use client'

import { useState, useEffect } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Loader2, Upload, CheckCircle2, AlertCircle, Settings } from 'lucide-react'
import { toast } from '@/components/ui/use-toast'

type LocalEvent = {
  id: string
  title: string
  description: string | null
  start_time: string
  end_time: string
  status: string
}

type PushResultItem = {
  eventId: string
  success: boolean
  googleEventId?: string
  error?: string
}

type Props = {
  isOpen: boolean
  onClose: () => void
  onPushComplete?: () => void
}

export function ExportToGoogleModal({ isOpen, onClose, onPushComplete }: Props) {
  const [events, setEvents] = useState<LocalEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [pushing, setPushing] = useState(false)
  const [pushResults, setPushResults] = useState<PushResultItem[] | null>(null)
  const [googleConnected, setGoogleConnected] = useState<boolean | null>(null)
  const [pushError, setPushError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return
    setLoading(true)
    setPushResults(null)
    setSelectedIds(new Set())
    setPushError(null)
    setGoogleConnected(null)

    // Check Google connection status + fetch events in parallel
    const checkConnection = fetch('/api/integrations/status', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : { connections: [] }))
      .then((data) => {
        const connections = (data.connections ?? []) as Array<{ provider: string; status: string }>
        const google = connections.find((c) => c.provider === 'google')
        setGoogleConnected(!!google && google.status === 'active')
      })
      .catch(() => setGoogleConnected(false))

    const start = new Date()
    start.setDate(start.getDate() - 7)
    const end = new Date()
    end.setDate(end.getDate() + 120)

    const fetchEvents = fetch(
      `/api/unified/events?source=local&start=${start.toISOString()}&end=${end.toISOString()}`,
      { credentials: 'include' }
    )
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .then((data) => {
        const items = (data.events ?? []) as LocalEvent[]
        setEvents(items)
      })
      .catch(() => setEvents([]))

    Promise.all([checkConnection, fetchEvents]).finally(() => setLoading(false))
  }, [isOpen])

  const allSelected = events.length > 0 && selectedIds.size === events.length

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(events.map((e) => e.id)))
    }
  }

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const handlePush = async () => {
    if (selectedIds.size === 0) return
    setPushing(true)
    setPushResults(null)
    setPushError(null)

    try {
      const res = await fetch('/api/integrations/google/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ eventIds: Array.from(selectedIds) }),
      })

      const data = await res.json()

      if (!res.ok) {
        const errorMsg = data.error ?? 'Could not push events to Google'
        setPushError(errorMsg)
        toast({
          title: 'Export failed',
          description: errorMsg,
          variant: 'destructive',
        })
        return
      }

      setPushResults(data.results ?? [])

      const pushed = data.pushed ?? 0
      const skipped = data.skipped ?? 0
      const failed = data.failed ?? 0

      if (pushed > 0) {
        toast({
          title: 'Exported to Google Calendar',
          description: `${pushed} event${pushed === 1 ? '' : 's'} pushed${skipped > 0 ? `, ${skipped} already exported` : ''}${failed > 0 ? `, ${failed} failed` : ''}`,
        })
        onPushComplete?.()
      } else if (skipped > 0) {
        toast({
          title: 'Already exported',
          description: `${skipped} event${skipped === 1 ? ' was' : 's were'} already on Google Calendar`,
        })
      }
    } catch {
      toast({
        title: 'Export failed',
        description: 'Network error — check your connection',
        variant: 'destructive',
      })
    } finally {
      setPushing(false)
    }
  }

  const formatTime = (iso: string) => {
    const d = new Date(iso)
    return d.toLocaleString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const getResultForEvent = (eventId: string): PushResultItem | undefined => {
    return pushResults?.find((r) => r.eventId === eventId)
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-lg max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Export to Google Calendar</DialogTitle>
          <DialogDescription>
            Select events to push to your Google Calendar.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading events...
          </div>
        ) : googleConnected === false ? (
          <div className="py-8 text-center space-y-3">
            <AlertCircle className="h-8 w-8 text-amber-500 mx-auto" />
            <p className="text-sm font-medium">Google Calendar not connected</p>
            <p className="text-xs text-muted-foreground">
              Connect your Google account in Settings to export events.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                onClose()
                // Navigate to settings — use window.location for simplicity
                window.location.hash = '#settings'
              }}
            >
              <Settings className="h-3.5 w-3.5" />
              Open Settings
            </Button>
          </div>
        ) : events.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            No local events found. Create some events first.
          </div>
        ) : (
          <>
            {/* Inline push error */}
            {pushError && (
              <div className="flex items-start gap-2 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300 mb-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p>{pushError}</p>
                  {pushError.toLowerCase().includes('not connected') && (
                    <button
                      type="button"
                      className="text-xs underline mt-1"
                      onClick={() => {
                        onClose()
                        window.location.hash = '#settings'
                      }}
                    >
                      Go to Settings
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Select all */}
            <div className="flex items-center gap-2 px-1 pb-2 border-b">
              <Checkbox
                id="select-all"
                checked={allSelected}
                onCheckedChange={toggleAll}
              />
              <label htmlFor="select-all" className="text-sm font-medium cursor-pointer">
                Select all ({events.length})
              </label>
              {selectedIds.size > 0 && (
                <span className="text-xs text-muted-foreground ml-auto">
                  {selectedIds.size} selected
                </span>
              )}
            </div>

            {/* Event list */}
            <div className="flex-1 overflow-y-auto space-y-1 py-2 min-h-0">
              {events.map((event) => {
                const result = getResultForEvent(event.id)
                return (
                  <label
                    key={event.id}
                    className="flex items-start gap-3 rounded-md px-2 py-2 hover:bg-muted/50 cursor-pointer"
                  >
                    <Checkbox
                      checked={selectedIds.has(event.id)}
                      onCheckedChange={() => toggleOne(event.id)}
                      disabled={pushing}
                      className="mt-0.5"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{event.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatTime(event.start_time)}
                      </p>
                    </div>
                    {result && (
                      <div className="shrink-0 mt-0.5">
                        {result.success && result.googleEventId ? (
                          <CheckCircle2 className="h-4 w-4 text-green-500" />
                        ) : result.success ? (
                          <span className="text-xs text-muted-foreground">exists</span>
                        ) : (
                          <AlertCircle className="h-4 w-4 text-red-500" />
                        )}
                      </div>
                    )}
                  </label>
                )
              })}
            </div>
          </>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={pushing}>
            {pushResults ? 'Done' : 'Cancel'}
          </Button>
          {!pushResults && events.length > 0 && googleConnected !== false && (
            <Button
              onClick={handlePush}
              disabled={selectedIds.size === 0 || pushing}
              className="gap-1.5"
            >
              {pushing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Push {selectedIds.size} event{selectedIds.size === 1 ? '' : 's'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
