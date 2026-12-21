'use client'

import { useState } from 'react'
import { Bell, Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import {
  buildReminderEntry,
  clockLabel,
  label,
  DAY_END_MINUTES,
  DAY_START_MINUTES,
  DAY_STEP_MINUTES,
  DEFAULT_MINUTES,
  DEFAULT_TIME_MINUTES,
  MAX_MINUTES,
  MIN_MINUTES,
  PRESETS,
  STEP_MINUTES,
  type DayRelation,
} from './reminderEntry'

/**
 * Inline reminder picker shown after the assistant creates an event.
 *
 * Replaces a text round-trip: the assistant used to ask "want a reminder?", the
 * user said "yes", and the model then had to ask *when* because the system
 * prompt forbids inventing an offset. Two turns to set a number.
 *
 * All-day events take a different shape. A relative offset is measured from the
 * event's start, and an all-day event starts at local midnight — so "15 minutes
 * before" on an all-day task fires at 11:45pm the *previous* night, which is
 * never what anyone means. For those we ask for a time of day instead and write
 * a `local_time` entry, the same shape `lib/notifications/defaultReminders.ts`
 * uses for all-day events synced from linked calendars.
 */

export type ReminderPickerMeta = {
  eventId: string
  title: string
  /** ISO start, so the card can show when the reminder would actually land. */
  startTime?: string
  /** All-day events get a time-of-day picker rather than an offset. */
  allDay?: boolean
}

export function ReminderPickerCard({ meta }: { meta: ReminderPickerMeta }) {
  const allDay = meta.allDay === true

  const [minutes, setMinutes] = useState(DEFAULT_MINUTES)
  const [timeMinutes, setTimeMinutes] = useState(DEFAULT_TIME_MINUTES)
  const [dayRelation, setDayRelation] = useState<DayRelation>('event_day')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setSaving(true)
    setError(null)

    const entry = buildReminderEntry({ allDay, minutes, timeMinutes, dayRelation })

    const res = await fetch('/api/events', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: meta.eventId,
        // PATCH /api/events re-syncs the reminder queue after applying this,
        // so nothing else needs to be called to make it actually fire.
        reminder_schedule: [entry],
      }),
    }).catch(() => null)

    setSaving(false)

    if (!res || !res.ok) {
      setError('Could not set that reminder. Try again, or set it on the event.')
      return
    }

    setSaved(
      allDay
        ? `${clockLabel(timeMinutes)} ${dayRelation === 'day_before' ? 'the day before' : 'on the day'}`
        : label(minutes),
    )
  }

  if (dismissed) return null

  if (saved !== null) {
    // Only the relative case can name a wall-clock time here; the all-day case
    // already reads as one, and computing it would mean guessing the user's
    // timezone rather than the server-side one the queue actually uses.
    const when =
      !allDay && meta.startTime
        ? new Date(new Date(meta.startTime).getTime() - minutes * 60_000).toLocaleTimeString([], {
            hour: 'numeric',
            minute: '2-digit',
          })
        : null
    return (
      <div className="rounded-xl border bg-card/50 p-4 text-sm">
        <div className="flex items-center gap-2">
          <Check className="h-4 w-4 text-[#34D399]" />
          <span>
            Reminder set for {saved.replace(' before', '')}
            {allDay ? '' : ' before'}
            {when ? ` — you'll be notified at ${when}` : ''}.
          </span>
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-xl border bg-card/50 p-4">
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 text-[#7C5CFF]" />
        <p className="text-sm font-medium">Remind me about “{meta.title}”</p>
      </div>

      {allDay ? (
        <>
          <div className="mt-4">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">What time?</span>
              <span className="text-sm font-semibold">{clockLabel(timeMinutes)}</span>
            </div>
            <Slider
              className="mt-3"
              value={[timeMinutes]}
              min={DAY_START_MINUTES}
              max={DAY_END_MINUTES}
              step={DAY_STEP_MINUTES}
              onValueChange={([v]) => setTimeMinutes(v)}
              aria-label="Time of day to send the reminder"
              disabled={saving}
            />
            <div className="mt-2 flex justify-between text-xs text-muted-foreground">
              <span>{clockLabel(DAY_START_MINUTES)}</span>
              <span>{clockLabel(DAY_END_MINUTES)}</span>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {(
              [
                ['event_day', 'On the day'],
                ['day_before', 'The day before'],
              ] as const
            ).map(([value, text]) => (
              <button
                key={value}
                type="button"
                onClick={() => setDayRelation(value)}
                disabled={saving}
                className={[
                  'rounded-lg border px-2.5 py-1 text-xs transition-colors',
                  dayRelation === value
                    ? 'border-[#7C5CFF] bg-[#7C5CFF]/15'
                    : 'border-border hover:border-[#7C5CFF]/60',
                ].join(' ')}
              >
                {text}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="mt-4">
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-muted-foreground">How far ahead?</span>
              <span className="text-sm font-semibold">{label(minutes)}</span>
            </div>
            <Slider
              className="mt-3"
              value={[Math.min(minutes, MAX_MINUTES)]}
              min={MIN_MINUTES}
              max={MAX_MINUTES}
              step={STEP_MINUTES}
              onValueChange={([v]) => setMinutes(v)}
              aria-label="Minutes before the event"
              disabled={saving}
            />
            <div className="mt-2 flex justify-between text-xs text-muted-foreground">
              <span>{MIN_MINUTES}m</span>
              <span>{MAX_MINUTES / 60}h</span>
            </div>
          </div>

          {/* The slider covers the common range in five-minute steps; these are the
              offsets that sit outside it or that people reach for directly. */}
          <div className="mt-3 flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setMinutes(p)}
                disabled={saving}
                className={[
                  'rounded-lg border px-2.5 py-1 text-xs transition-colors',
                  minutes === p
                    ? 'border-[#7C5CFF] bg-[#7C5CFF]/15'
                    : 'border-border hover:border-[#7C5CFF]/60',
                ].join(' ')}
              >
                {label(p)}
              </button>
            ))}
          </div>
        </>
      )}

      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

      <div className="mt-4 flex gap-2">
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? (
            <>
              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> Setting…
            </>
          ) : (
            'Set reminder'
          )}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDismissed(true)} disabled={saving}>
          No thanks
        </Button>
      </div>
    </div>
  )
}
