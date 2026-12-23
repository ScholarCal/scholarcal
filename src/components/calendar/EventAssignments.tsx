'use client'

import React, { useEffect, useState } from 'react'
import { ExternalLink, UserPlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  assigneeActionLabel,
  assigneeNextStatuses,
  assignmentRoleLabel,
  assignmentStatusLabel,
  assignmentStatusTone,
  safeWorkLinks,
  shouldShowAssignmentsPanel,
  workStatusLabel,
  type EventAssignmentsPayload,
  type ViewWork,
} from '@/lib/organizations/assignmentsView'

const TONE_CLASS: Record<ReturnType<typeof assignmentStatusTone>, string> = {
  attention: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  active: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  muted: 'bg-muted text-muted-foreground',
  neutral: 'bg-accent text-accent-foreground',
}

function WorkLinks({ work }: { work: ViewWork }) {
  const links = safeWorkLinks(work?.links)
  if (links.length === 0) return null
  return (
    <ul className="mt-1 space-y-0.5">
      {links.map((link) => (
        <li key={link.href}>
          <a href={link.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline break-all">
            <ExternalLink className="h-3 w-3 shrink-0" />{link.text}
          </a>
        </li>
      ))}
    </ul>
  )
}

/**
 * ORG-011: assignees, their status and instructions, the work status with
 * links, and an Assign control for editors of an organization calendar.
 * Renders nothing for events outside an organization that carry no work.
 */
export function EventAssignments({ eventId }: { eventId: string }) {
  const [data, setData] = useState<EventAssignmentsPayload | null>(null)
  const [revision, setRevision] = useState(0)
  const [open, setOpen] = useState(false)
  const [assignee, setAssignee] = useState('')
  const [role, setRole] = useState('reviewer')
  const [instructions, setInstructions] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const validId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(eventId)

  useEffect(() => {
    if (!validId) return
    let live = true
    fetch(`/api/events/${eventId}/assignments?options=1`, { credentials: 'include', cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (live) setData(body?.data ?? null) })
      .catch(() => { if (live) setData(null) })
    return () => { live = false }
  }, [eventId, revision, validId])

  if (!validId || !data || !shouldShowAssignmentsPanel(data)) return null

  async function send(path: string, init: RequestInit) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(path, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error ?? 'Request failed')
      setRevision((value) => value + 1)
      return true
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Request failed')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function assign() {
    if (!assignee || busy) return
    const ok = await send(`/api/events/${eventId}/assignments`, {
      method: 'POST',
      body: JSON.stringify({ assignee, role, instructions: instructions.trim() || null }),
    })
    if (ok) { setOpen(false); setAssignee(''); setInstructions('') }
  }

  return (
    <div className="border rounded-lg px-3 py-2 space-y-2 text-sm" data-testid="event-assignments">
      {data.work && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            Work: <span className="text-foreground">{workStatusLabel(data.work.status)}</span>
            {data.work.job_ref ? <span className="ml-1 text-muted-foreground">· {data.work.job_ref}</span> : null}
          </p>
          {data.work.summary && <p className="text-xs whitespace-pre-wrap mt-0.5">{data.work.summary}</p>}
          <WorkLinks work={data.work} />
        </div>
      )}

      {data.assignments.length > 0 && (
        <ul className="space-y-1.5">
          {data.assignments.map((item) => (
            <li key={item.id} className="rounded-md bg-muted/40 px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="font-medium truncate">{item.assignee_name}</span>
                <span className="text-xs text-muted-foreground">{assignmentRoleLabel(item.role)}</span>
                <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] ${TONE_CLASS[assignmentStatusTone(item.status)]}`}>
                  {assignmentStatusLabel(item.status)}
                </span>
                {data.can_assign && (
                  <button
                    type="button"
                    aria-label={`Remove ${item.assignee_name}`}
                    className="p-0.5 text-muted-foreground hover:text-destructive"
                    disabled={busy}
                    onClick={() => void send(`/api/events/${eventId}/assignments?assignment_id=${item.id}`, { method: 'DELETE' })}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              {item.instructions && <p className="mt-1 text-xs whitespace-pre-wrap">{item.instructions}</p>}
              {item.assigned_by_name && <p className="mt-0.5 text-[11px] text-muted-foreground">Assigned by {item.assigned_by_name}</p>}
              <WorkLinks work={item.depends_on_work ?? null} />
              {item.mine && assigneeNextStatuses(item.status).length > 0 && (
                <div className="mt-1 flex gap-1.5">
                  {assigneeNextStatuses(item.status).map((next) => (
                    <Button key={next} size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={busy}
                      onClick={() => void send('/api/assignments', { method: 'PATCH', body: JSON.stringify({ id: item.id, status: next }) })}>
                      {assigneeActionLabel(next)}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {data.can_assign && !open && (
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs" onClick={() => setOpen(true)}>
          <UserPlus className="h-3.5 w-3.5" />Assign
        </Button>
      )}
      {data.can_assign && open && (
        <div className="space-y-1.5">
          <div className="flex gap-1.5">
            <select aria-label="Member" className="h-7 flex-1 rounded-md border bg-background px-2 text-xs" value={assignee} onChange={(event) => setAssignee(event.target.value)}>
              <option value="">Choose a member…</option>
              {(data.assignee_options ?? []).map((option) => (
                <option key={option.user_id} value={option.user_id}>{option.name}</option>
              ))}
            </select>
            <select aria-label="Role" className="h-7 rounded-md border bg-background px-2 text-xs" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="reviewer">Reviewer</option>
              <option value="worker">Worker</option>
              <option value="attendee">Attendee</option>
            </select>
          </div>
          <Textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={4000}
            placeholder="What should they do? (optional)" className="min-h-[56px] text-xs" />
          <div className="flex justify-end gap-1.5">
            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="button" size="sm" className="h-7 text-xs" disabled={!assignee || busy} onClick={() => void assign()}>Assign</Button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
