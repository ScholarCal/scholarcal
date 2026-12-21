'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Clock, Download, MapPin, Video } from 'lucide-react'
import type { publicEvent } from '@/lib/calendar/eventShare'

type Props = { event: ReturnType<typeof publicEvent>, token: string, canAdd: boolean }

export function SharedEventCard({ event, token, canAdd }: Props) {
  const [zone, setZone] = useState('UTC')
  const [state, setState] = useState<'idle' | 'adding' | 'added' | 'failed'>('idle')
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'), [])
  const start = new Date(event.start_time)
  const end = new Date(event.end_time)
  if (event.all_day && end > start) end.setUTCDate(end.getUTCDate() - 1)
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone: event.all_day ? 'UTC' : zone, dateStyle: 'full',
  })
  const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeStyle: 'short' })
  async function add() {
    setState('adding')
    try {
      const response = await fetch('/api/shared-event/' + token, { method: 'POST' })
      setState(response.ok ? 'added' : 'failed')
    } catch { setState('failed') }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-4 py-10 text-slate-900">
      <article className="w-full min-w-0 max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9">
        <div className="flex items-center gap-2 text-sm font-semibold text-teal-700">
          <CalendarDays size={18} /> ScholarCal <span className="font-normal text-slate-500"> · Shared event</span>
        </div>
        <h1 className="my-6 break-words text-3xl font-semibold tracking-tight">{event.title}</h1>
        <div className="space-y-4 text-sm text-slate-700">
          <div className="flex gap-3">
            <Clock className="mt-0.5 shrink-0" size={17} />
            <div>
              <p className="font-medium">{date.formatRange(start, end)}</p>
              <p className="mt-1 text-slate-500">{event.all_day ? 'All day' : `${time.format(start)} – ${time.format(end)} · ${zone.replaceAll('_', ' ')}`}</p>
            </div>
          </div>
          {event.location && <div className="flex gap-3"><MapPin size={17} className="shrink-0" />{event.location}</div>}
          {event.conference_link && <a href={event.conference_link} rel="noreferrer" className="flex items-center gap-3 font-medium text-teal-700">
            <Video size={17} /> Join meeting
          </a>}
          {event.description && <p className="whitespace-pre-wrap break-words">{event.description}</p>}
        </div>
        <div className="mt-7 grid gap-3 border-t border-slate-100 pt-6 text-center text-sm font-medium">
          {canAdd && <button className="rounded-lg bg-teal-700 p-3 text-white hover:bg-teal-800" onClick={add}
            disabled={state === 'adding' || state === 'added'}>
            {state === 'added' ? 'Added to ScholarCal' : state === 'adding' ? 'Adding…' : 'Add to my ScholarCal'}
          </button>}
          {state === 'failed' && <p role="alert">Could not add this event. Check that the link is still active.</p>}
          <a className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 p-3 hover:bg-slate-50"
            download href={`/api/events/${event.id}/ical?share=${token}`}>
            <Download size={16} /> Add to calendar (.ics)
          </a>
        </div>
      </article>
    </main>
  )
}
