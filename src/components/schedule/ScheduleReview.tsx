'use client'

import { useState } from 'react'
import { CalendarDays, CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ScheduleProposal } from '@/lib/scheduleImport/proposal'
import { SCHEDULE_IMPORTED_EVENT, dispatchWalkthroughEvent } from '@/lib/onboarding/walkthrough/events'

export const scheduleFormats = '.pdf,.jpg,.jpeg,.png,.webp,.ics,.csv'
type Receipt = { status: 'imported'; imported: number; warnings?: string[] }
const path = '/api/public/v1/schedule-imports'

export async function proposeSchedule(files: File[], calendar = 'personal', tag?: string): Promise<ScheduleProposal | Receipt> {
  const form = new FormData()
  for (const file of files) form.append('file', file)
  form.append('calendar_id', calendar)
  if (tag?.trim()) form.append('source_tag', tag)
  const response = await fetch(path, { method: 'POST', body: form })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data.status) throw new Error(data.error ?? 'Could not read this file. Please try again.')
  return data
}

export function ScheduleReview({ proposal, onCancel }: {
  proposal: ScheduleProposal | Receipt
  onCancel?: () => void
}) {
  const [start, setStart] = useState(proposal.status === 'needs_confirmation' ? proposal.term_start ?? '' : '')
  const [end, setEnd] = useState(proposal.status === 'needs_confirmation' ? proposal.term_end ?? '' : '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [receipt, setReceipt] = useState<Receipt | null>(proposal.status === 'imported' ? proposal : null)

  if (receipt) return (
    <div role="status" className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs">
      <p className="flex items-center gap-1.5 font-medium"><CheckCircle2 className="size-4 text-emerald-500" /> {receipt.imported} events on your calendar</p>
      {receipt.warnings?.map(w => <p key={w}>{w}</p>)}
      {onCancel && <Button size="sm" variant="ghost" onClick={onCancel}>Done</Button>}
    </div>
  )
  if (proposal.status !== 'needs_confirmation') return null

  async function confirm(id: string) {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(path + '/' + id + '/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ term_start: start, term_end: end }),
      })
      const data = await response.json()
      if (!response.ok || data.status !== 'imported') throw new Error(data.error ?? 'Please retry confirmation.')
      setReceipt(data)
      window.dispatchEvent(new CustomEvent('refreshCalendarEvents'))
      dispatchWalkthroughEvent(SCHEDULE_IMPORTED_EVENT, { imported: data.imported })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not confirm. Please retry.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Review schedule" className="min-w-0 space-y-3 rounded-lg border bg-background p-3 text-xs text-foreground shadow-sm">
      <div>
        <h4 className="flex items-center gap-1.5 font-semibold"><CalendarDays className="size-4" /> Review schedule</h4>
        <p className="mt-1 break-words text-muted-foreground">{proposal.calendar_name} · {proposal.timezone}</p>
      </div>
      <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,130px),1fr))]">
        <label>Term starts<Input type="date" disabled={busy} className="mt-1 h-8 min-w-0 text-xs" value={start} onChange={e => setStart(e.target.value)} /></label>
        <label>Term ends<Input type="date" disabled={busy} className="mt-1 h-8 min-w-0 text-xs" min={start} value={end} onChange={e => setEnd(e.target.value)} /></label>
      </div>
      <ul className="max-h-44 divide-y overflow-y-auto border-y">
        {proposal.events.map((event, i) => (
          <li className="break-words py-2" key={i}>
            <div className="font-medium">{event.title}</div>
            <div className="text-muted-foreground">{event.day_of_week} · {event.start_time}–{event.end_time}</div>
            {event.location && <div className="text-muted-foreground">{event.location}</div>}
          </li>
        ))}
      </ul>
      {proposal.warnings.map(w => <p className="text-muted-foreground" key={w}>{w}</p>)}
      {(!start || !end || start > end) && <p>Check both term dates to continue.</p>}
      {message && <p role="alert">{message}</p>}
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="sm" className="h-8 grow px-2 text-xs" disabled={busy || !start || !end || start > end} onClick={() => void confirm(proposal.id)}>
          {busy && <Loader2 className="mr-1 size-3 animate-spin" />}Confirm import
        </Button>
        {onCancel && <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" disabled={busy} onClick={onCancel}>Cancel</Button>}
      </div>
    </section>
  )
}

export function AgentScheduleUpload() {
  const [review, setReview] = useState<ScheduleProposal | Receipt>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  if (review) return <ScheduleReview proposal={review} onCancel={() => setReview(undefined)} />
  return (
    <div className="space-y-2 py-2 text-xs">
      <p>Choose a PDF, image, ICS or CSV. Review the term and weekly classes before adding them to Personal.</p>
      <Input type="file" aria-label="Give your agent a schedule" accept={scheduleFormats} disabled={busy}
        onChange={async e => {
          const file = e.target.files?.[0]
          if (!file) return
          e.target.value = ''
          setBusy(true)
          setStatus('')
          try { setReview(await proposeSchedule([file])) }
          catch (error) { setStatus(error instanceof Error ? error.message : 'Try another file.') }
          finally { setBusy(false) }
        }} />
      <p role="status">{busy ? 'Reading schedule…' : status}</p>
    </div>
  )
}
