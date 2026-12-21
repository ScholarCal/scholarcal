import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { EventSaveError } from '@/lib/calendar/eventSave'

export function EventSaveFeedback({ error, saving, onOverride }: {
  error: Error | null
  saving: boolean
  onOverride: () => void
}) {
  const feedbackRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (error) feedbackRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [error])
  if (!error) return null
  const conflicts = error instanceof EventSaveError ? error.conflicts : []
  return (
    <div ref={feedbackRef} role="alert" className="space-y-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
      <p>{error.message}</p>
      {conflicts.length > 0 && <ul className="space-y-1 text-xs">
        {conflicts.slice(0, 5).map((conflict, index) => {
          const start = new Date(conflict.start_time ?? conflict.start ?? '')
          const end = new Date(conflict.end_time ?? conflict.end ?? '')
          const valid = Number.isFinite(start.getTime()) && Number.isFinite(end.getTime())
          return <li key={index}>
            {conflict.title || 'Connected calendar event'}
            {valid && ` · ${start.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}–${end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
          </li>
        })}
      </ul>}
      {error instanceof EventSaveError && error.canOverride && <>
        <p className="text-xs">Choose another time, or save with this overlap.</p>
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onOverride}>Save anyway</Button>
      </>}
    </div>
  )
}
