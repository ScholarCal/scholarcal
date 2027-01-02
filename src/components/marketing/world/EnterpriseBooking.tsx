'use client'

import { useFormTrap } from '@/components/FormTrap'
import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

type Slot = { start: string; end: string }

type Availability = {
  slots: Slot[]
  configured: boolean
  durationMinutes: number
}

function groupByDay(slots: Slot[], timezone: string) {
  const groups = new Map<string, Slot[]>()
  for (const slot of slots) {
    const key = new Date(slot.start).toLocaleDateString('en-US', {
      timeZone: timezone,
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    })
    const list = groups.get(key)
    if (list) list.push(slot)
    else groups.set(key, [slot])
  }
  return [...groups.entries()]
}

export function EnterpriseBooking() {
  const timezone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
    [],
  )

  const trap = useFormTrap()
  const [availability, setAvailability] = useState<Availability | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Slot | null>(null)
  const [activeDay, setActiveDay] = useState<string | null>(null)
  // Days are paged a week at a time. Four weeks of tabs in one scrolling strip
  // is unusable — you cannot see where you are, and the times below shift under
  // you as it scrolls.
  const [weekOffset, setWeekOffset] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch(`/api/enterprise/availability?timezone=${encodeURIComponent(timezone)}`)
      .then((r) => r.json())
      .then((data: Availability) => {
        if (!active) return
        setAvailability(data)
        setLoading(false)
      })
      .catch(() => {
        if (!active) return
        setAvailability({ slots: [], configured: false, durationMinutes: 30 })
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [timezone])

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!selected) {
      setError('Pick a time first.')
      return
    }
    setSubmitting(true)
    setError(null)

    const form = e.currentTarget
    const value = (n: string) =>
      (form.elements.namedItem(n) as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? ''

    const res = await fetch('/api/enterprise/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...trap.headers() },
      body: JSON.stringify({
        slotStart: selected.start,
        slotEnd: selected.end,
        timezone,
        name: value('name'),
        email: value('email'),
        company: value('company'),
        teamSize: value('teamSize'),
        useCase: value('useCase'),
      }),
    }).catch(() => null)

    setSubmitting(false)

    if (!res || !res.ok) {
      const message = res ? ((await res.json().catch(() => null))?.error as string) : null
      setError(message || 'Something went wrong. Please try again.')
      return
    }
    setDone(true)
  }

  if (done && selected) {
    const when = new Date(selected.start).toLocaleString('en-US', {
      timeZone: timezone,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
    return (
      <div className="rounded-xl border bg-card/50 p-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#34D399]/15">
          <Check className="h-6 w-6 text-[#34D399]" />
        </div>
        <h3 className="mt-5 text-xl font-semibold">Request sent</h3>
        <p className="mx-auto mt-3 max-w-md text-muted-foreground">
          You asked for <strong className="text-foreground">{when}</strong> ({timezone}). We&apos;ll
          confirm by email shortly — if that slot has just gone, we&apos;ll offer the nearest
          alternative.
        </p>
      </div>
    )
  }

  const grouped = availability ? groupByDay(availability.slots, timezone) : []
  const hasSlots = grouped.length > 0

  const DAYS_PER_PAGE = 7
  const maxWeek = Math.max(0, Math.ceil(grouped.length / DAYS_PER_PAGE) - 1)
  const visibleDays = grouped.slice(
    weekOffset * DAYS_PER_PAGE,
    weekOffset * DAYS_PER_PAGE + DAYS_PER_PAGE,
  )
  // Keep the selection inside the page being viewed, so the times below always
  // correspond to a day that is actually visible.
  const selectedDay =
    visibleDays.find(([d]) => d === activeDay)?.[0] ?? visibleDays[0]?.[0] ?? grouped[0]?.[0]

  return (
    <form onSubmit={handleSubmit} className="grid gap-10 lg:grid-cols-[1.05fr_1fr]">
      {trap.field}
      {/* Slot picker — powered by ScholarCal's own availability engine */}
      <div>
        <div className="flex items-center gap-2">
          <CalendarClock className="h-5 w-5 text-[#7C5CFF]" />
          <h3 className="font-semibold">Pick a time</h3>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          {availability?.durationMinutes ?? 30}-minute call, shown in your local time.
        </p>

        <div className="mt-6">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Finding open times…
            </div>
          ) : hasSlots ? (
            <div>
              {/* Days first, then that day's times — a flat list of every slot
                  across two weeks is a wall of identical buttons. */}
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => Math.max(0, w - 1))}
                  disabled={weekOffset === 0}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-40"
                  aria-label="Previous week"
                >
                  ‹
                </button>
                <span className="text-xs text-muted-foreground">
                  {weekOffset === 0 ? 'This week' : `In ${weekOffset} week${weekOffset > 1 ? 's' : ''}`}
                </span>
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => Math.min(maxWeek, w + 1))}
                  disabled={weekOffset >= maxWeek}
                  className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-40"
                  aria-label="Next week"
                >
                  ›
                </button>
              </div>

              <div
                role="tablist"
                aria-label="Available days"
                className="grid grid-cols-4 gap-2 sm:grid-cols-7"
              >
                {visibleDays.map(([day, slots]) => {
                  const isActive = selectedDay === day
                  const [weekday, ...rest] = day.split(', ')
                  return (
                    <button
                      key={day}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveDay(day)}
                      className={[
                        'rounded-xl border px-2 py-3 text-center transition-colors',
                        isActive
                          ? 'border-[#7C5CFF] bg-[#7C5CFF]/10'
                          : 'border-border hover:border-[#7C5CFF]/50',
                      ].join(' ')}
                    >
                      <span className="block text-[11px] text-muted-foreground">
                        {weekday.slice(0, 3)}
                      </span>
                      <span className="block text-sm font-semibold">{rest.join(' ')}</span>
                    </button>
                  )
                })}
              </div>

              <div className="mt-5 grid max-h-[280px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
                {(grouped.find(([d]) => d === selectedDay)?.[1] ?? []).map(
                  (slot) => {
                    const active = selected?.start === slot.start
                    return (
                      <button
                        key={slot.start}
                        type="button"
                        onClick={() => setSelected(slot)}
                        aria-pressed={active}
                        className={[
                          'rounded-lg border px-3 py-2 text-sm transition-colors',
                          active
                            ? 'border-[#7C5CFF] bg-[#7C5CFF]/15 text-foreground'
                            : 'border-border hover:border-[#7C5CFF]/60',
                        ].join(' ')}
                      >
                        {new Date(slot.start).toLocaleTimeString('en-US', {
                          timeZone: timezone,
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </button>
                    )
                  },
                )}
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              No open slots are published right now. Fill in the form and tell us when suits you —
              we&apos;ll come back with times.
            </p>
          )}
        </div>
      </div>

      {/* Qualification */}
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="name">Name</Label>
          <Input id="name" name="name" required maxLength={120} placeholder="Your name" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Work email</Label>
          <Input id="email" name="email" type="email" required placeholder="you@company.com" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="company">Company</Label>
          <Input id="company" name="company" required maxLength={160} placeholder="Company name" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="teamSize">Team size</Label>
          <Input id="teamSize" name="teamSize" maxLength={40} placeholder="e.g. 25–100" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="useCase">What would you want ScholarCal to do?</Label>
          <Textarea
            id="useCase"
            name="useCase"
            rows={4}
            maxLength={2000}
            placeholder="The workflow you'd want a tuned version of ScholarCal to handle."
          />
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <Button type="submit" size="lg" className="w-full" disabled={submitting || !selected}>
          {submitting ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Sending…
            </>
          ) : selected ? (
            'Request this time'
          ) : (
            'Pick a time to continue'
          )}
        </Button>
      </div>
    </form>
  )
}
