'use client'

import { EventParticipants } from '@/lib/calendar/EventParticipants'
import { useState, useEffect, useRef } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog'
import { EventShareButton } from './calendar/EventShareButton'
import { EventLinkedNotes } from './events/EventLinkedNotes'
import { EventAssignments } from './calendar/EventAssignments'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { VideoMeetingPicker } from './calendar/VideoMeetingPicker'
import { CalendarIcon, ClockIcon, MapPin, Pencil, Trash2, X, Check, Loader2, MessageSquare, ChevronDown, ChevronUp, Send, ExternalLink, Video } from 'lucide-react'
import { conferenceProviderLabel, safeConferenceHref, type Event } from '@/types/event'
import { format } from 'date-fns'
import { eventEditRange, moveEventStart } from '@/lib/calendar/eventEdit'
import { updateCalendarEvent } from '@/lib/calendar/eventSave'
import { EventSaveFeedback } from '@/components/calendar/EventSaveFeedback'
import { toast } from '@/components/ui/use-toast'
import { Badge } from '@/components/ui/badge'
import { getEventBadges } from '@/lib/calendarUx'
import { courseKeyFromTitle } from '@/lib/calendar/eventColors'
import { CourseColorPin } from '@/components/calendar/CourseColorPin'

interface EventDetailsDialogProps {
  isOpen: boolean
  onClose: () => void
  event: Event
  onDeleted?: () => void
  onUpdated?: () => void
}

function fmt(iso: string) {
  try { return format(new Date(iso), 'MMM d, yyyy h:mm a') }
  catch { return iso }
}

function fmtTime(iso: string) {
  try { return format(new Date(iso), 'h:mm a') }
  catch { return iso }
}

function fmtDate(iso: string) {
  try { return format(new Date(iso), 'EEEE, MMMM d, yyyy') }
  catch { return iso }
}

function safeDownloadName(title: string) {
  return title
    .trim()
    .replace(/[^\w\s-]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80) || 'scholarcal-event'
}

function toLocalDateStr(iso: string) {
  try {
    const d = new Date(iso)
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split('T')[0]
  } catch { return '' }
}

function toLocalTimeStr(iso: string) {
  try { return format(new Date(iso), 'HH:mm') }
  catch { return '' }
}

// ── Notes / Comments Section ──────────────────────────────────────────────────

interface Comment {
  id: string
  content: string
  created_at: string
  user_id: string
}

function NotesSection({ eventId }: { eventId: string }) {
  const [expanded, setExpanded] = useState(false)
  const [comments, setComments] = useState<Comment[]>([])
  const [loading, setLoading] = useState(false)
  const [newNote, setNewNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!expanded) return
    setLoading(true)
    fetch(`/api/events/${eventId}/comments`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : { comments: [] })
      .then(d => setComments(d.comments ?? []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [expanded, eventId])

  const handleAdd = async () => {
    if (!newNote.trim()) return
    setSubmitting(true)
    try {
      const res = await fetch(`/api/events/${eventId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ content: newNote.trim() }),
      })
      if (!res.ok) throw new Error('Failed')
      const { comment } = await res.json()
      setComments(prev => [...prev, comment])
      setNewNote('')
    } catch {
      toast({ title: 'Error', description: 'Could not add note.', variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (commentId: string) => {
    try {
      const res = await fetch(`/api/events/${eventId}/comments?commentId=${commentId}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      if (res.ok) {
        setComments(prev => prev.filter(c => c.id !== commentId))
      }
    } catch { /* silent */ }
  }

  return (
    <div className="border rounded-lg">
      <button
        type="button"
        className="w-full flex items-center justify-between px-3 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="flex items-center gap-1.5">
          <MessageSquare className="h-3.5 w-3.5" />
          Notes {comments.length > 0 && `(${comments.length})`}
        </span>
        {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>

      {expanded && (
        <div className="px-3 pb-3 space-y-2">
          {loading ? (
            <div className="text-xs text-muted-foreground py-2">Loading...</div>
          ) : (
            <>
              {comments.length === 0 && (
                <p className="text-xs text-muted-foreground py-1">No notes yet.</p>
              )}
              {comments.map(c => (
                <div key={c.id} className="group flex items-start gap-2 text-xs">
                  <div className="flex-1 bg-muted/50 rounded px-2 py-1.5">
                    <p className="whitespace-pre-wrap">{c.content}</p>
                    <span className="text-[10px] text-muted-foreground">
                      {format(new Date(c.created_at), 'MMM d, h:mm a')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(c.id)}
                    className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 text-muted-foreground hover:text-destructive"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              <div className="flex gap-1.5 mt-1">
                <Input
                  value={newNote}
                  onChange={e => setNewNote(e.target.value)}
                  placeholder="Add a note..."
                  className="text-xs h-7"
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleAdd() } }}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={handleAdd}
                  disabled={submitting || !newNote.trim()}
                >
                  <Send className="h-3 w-3" />
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ── View Mode ─────────────────────────────────────────────────────────────────

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google Calendar',
  microsoft: 'Microsoft Outlook',
  canvas: 'Canvas',
}

function isExternalEvent(event: Event): boolean {
  const provider = (event as any).provider
  return provider === 'google' || provider === 'microsoft' || provider === 'canvas'
}

/**
 * Recolouring a synced course from the read-only view.
 *
 * Only the course-level pin is offered, not a per-event colour: a provider event
 * is derived at read time and has no row of its own to store one on. Absent for
 * anything that is not coursework.
 */
function CourseColorControl({ event }: { event: Event }) {
  const courseKey = (event as any).course_context_code as string | null | undefined
  const [color, setColor] = useState<string>(() => {
    const current = (event as any).color
    return typeof current === 'string' && /^#[0-9a-fA-F]{6}$/.test(current) ? current : '#3b82f6'
  })

  if (!courseKey && !courseKeyFromTitle(event.title)) return null

  return (
    <div className="flex items-center gap-2 pt-1">
      <input
        type="color"
        value={color}
        onChange={(e) => setColor(e.target.value)}
        aria-label="Course colour"
        className="h-8 w-10 shrink-0 cursor-pointer rounded border p-0.5"
      />
      <div className="min-w-0 flex-1">
        <CourseColorPin courseKey={courseKey} title={event.title} color={color} />
      </div>
    </div>
  )
}

function ViewMode({
  event,
  onEdit,
  onDelete,
  onClose,
  deleting,
}: {
  event: Event
  onEdit: () => void
  onDelete: () => void
  onClose: () => void
  deleting: boolean
}) {
  const start = new Date(event.start_time)
  const end = new Date(event.end_time)
  const sameDay = start.toDateString() === end.toDateString()
  const isPointInTime = start.getTime() === end.getTime()
  const conferenceHref = safeConferenceHref(event.conference_link)
  const conferenceLabel = conferenceProviderLabel(event.conference_type, event.conference_link)

  return (
    <>
      <div className="space-y-4 py-2">
        {/* Color strip + title */}
        <div
          className="rounded-lg p-4 space-y-3"
          style={{ backgroundColor: (event as any).color ? `${(event as any).color}20` : undefined }}
        >
          <h3 className="text-lg font-semibold">{event.title}</h3>

          {(() => {
            const badges = getEventBadges(event as any)
            if (!badges.course && !badges.sourceType && !badges.completion && !badges.submission) return null
            return (
              <div className="flex flex-wrap gap-1">
                {badges.course && <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{badges.course}</Badge>}
                {badges.sourceType && <Badge variant="outline" className="text-[10px] px-1.5 py-0">{badges.sourceType}</Badge>}
                {badges.completion && <Badge variant="default" className="text-[10px] px-1.5 py-0">{badges.completion}</Badge>}
                {badges.submission && <Badge variant="outline" className="text-[10px] px-1.5 py-0">{badges.submission}</Badge>}
              </div>
            )
          })()}

          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <CalendarIcon className="h-4 w-4 shrink-0" />
            <span>{fmtDate(event.start_time)}</span>
          </div>

          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <ClockIcon className="h-4 w-4 shrink-0" />
            <span>
              {isPointInTime
                ? `${fmtTime(event.start_time)} (due)`
                : `${fmtTime(event.start_time)}${sameDay ? ` – ${fmtTime(event.end_time)}` : ` → ${fmt(event.end_time)}`}`}
            </span>
          </div>

          {event.location && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <MapPin className="h-4 w-4 shrink-0" />
              <span>{event.location}</span>
            </div>
          )}

          {/* This dialog is the read-only view, but "read-only" describes the
              time and title the provider owns — colour lives only in ScholarCal
              and is never written back, so a synced course can still be
              recoloured here. */}
          <CourseColorControl event={event} />

          {conferenceHref && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button asChild size="sm" variant="outline" className="gap-1.5">
                <a
                  href={conferenceHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  aria-label={`Join ${conferenceLabel} meeting (opens in a new tab)`}
                >
                  <Video className="h-3.5 w-3.5" />
                  {conferenceLabel === 'meeting' ? 'Join meeting' : `Join ${conferenceLabel}`}
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </Button>
              {event.conference_id && (
                <span className="text-xs text-muted-foreground">Meeting ID: {event.conference_id}</span>
              )}
            </div>
          )}
        </div>

        {event.description && (
          <div className="text-sm text-muted-foreground border rounded-lg p-3">
            {event.description}
          </div>
        )}

        {/* Tags */}
        {((event as any).tags ?? []).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {((event as any).tags as string[]).map((tag: string) => (
              <span key={tag} className="text-xs bg-accent text-accent-foreground rounded-full px-2 py-0.5">
                {tag}
              </span>
            ))}
          </div>
        )}

        {!event.is_read_only && <EventShareButton event={event} external={isExternalEvent(event)} />}
        <EventParticipants key={event.id} id={event.owned_user_event_id ?? event.id} readOnly={event.is_read_only} />
        <EventLinkedNotes key={`notes-${event.id}`} eventId={event.owned_user_event_id ?? event.id} eventTitle={event.title} />
        {/* ORG-011: assignees, work status and links on organization calendar events. */}
        {event.shared_calendar_id && <EventAssignments key={`assign-${event.id}`} eventId={event.owned_user_event_id ?? event.id} />}

        {/* Notes / Comments */}
        {event.id && <NotesSection eventId={event.id} />}
      </div>

      <DialogFooter className="gap-2">
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <a
            href={`/api/events/${event.id}/ical`}
            download={`${safeDownloadName(event.title)}.ics`}
            aria-label={`Add ${event.title} to Apple Calendar`}
          >
            <CalendarIcon className="h-3.5 w-3.5" />
            Add to Apple Calendar
          </a>
        </Button>
        {isExternalEvent(event) || (event as any).is_read_only ? (
          <>
            <p className="text-xs text-muted-foreground mr-auto">
              {isExternalEvent(event) 
                ? `Managed in ${PROVIDER_LABELS[(event as any).provider] ?? 'external calendar'}`
                : 'View-only shared event'
              }
            </p>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button variant="outline" size="sm" onClick={onEdit} className="gap-1.5">
              <Pencil className="h-3.5 w-3.5" /> Edit
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={onDelete}
              disabled={deleting}
              className="gap-1.5"
            >
              {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              Delete
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  )
}

// ── Edit Mode ─────────────────────────────────────────────────────────────────

function EditMode({
  event,
  onSaved,
  onCancel,
}: {
  event: Event
  onSaved: () => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(event.title)
  const [date, setDate] = useState(toLocalDateStr(event.start_time))
  const [endDate, setEndDate] = useState(toLocalDateStr(event.end_time))
  const [startTime, setStartTime] = useState(toLocalTimeStr(event.start_time))
  const [endTime, setEndTime] = useState(toLocalTimeStr(event.end_time))
  const [location, setLocation] = useState(event.location ?? '')
  const [description, setDescription] = useState(event.description ?? '')
  const [color, setColor] = useState<string>((event as any).color ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const savingRef = useRef(false)
  useEffect(() => { setError(null) }, [date, endDate, startTime, endTime])
  const [conferenceChoice, setConferenceChoice] = useState<'none' | 'meet' | 'teams' | 'zoom'>('none')
  const currentConferenceHref = safeConferenceHref(event.conference_link)
  const currentConferenceLabel = conferenceProviderLabel(event.conference_type, event.conference_link)

  const changeStart = (nextDate: string, nextTime: string) => {
    const moved = moveEventStart({ date, time: startTime, endDate, endTime }, nextDate, nextTime)
    if (moved) { setEndDate(moved.endDate); setEndTime(moved.endTime) }
    setDate(nextDate)
    setStartTime(nextTime)
  }

  const handleSave = async (allowOverlap = false) => {
    if (savingRef.current) return
    if (!title.trim()) { setError(new Error('Title is required')); return }
    savingRef.current = true
    setSaving(true)
    setError(null)

    try {
      const times = eventEditRange({ date, time: startTime, endDate, endTime })

      const patch: Record<string, unknown> = {
        id: event.id,
        title: title.trim(),
        ...times,
        ...(allowOverlap ? { availability_override: true } : {}),
        location: location || null,
        description: description || null,
      }
      if (color) patch.color = color
      if (conferenceChoice === 'meet') patch.addMeet = true
      if (conferenceChoice === 'teams') patch.addTeams = true
      if (conferenceChoice === 'zoom') patch.addZoom = true

      const body = await updateCalendarEvent(event.id, patch)

      const conferencing = body?.conferencing
      let descriptionText = 'Event updated successfully.'
      if (conferencing?.type === 'meet' && conferencing?.status === 'success' && conferencing?.conferenceLink) {
        descriptionText = 'Event updated and Google Meet link created.'
      } else if (conferencing?.type === 'meet' && conferencing?.status === 'pending') {
        descriptionText = 'Event updated. Meet link is still generating.'
      } else if (conferencing?.type === 'meet' && conferencing?.status === 'failed') {
        descriptionText = `Event updated. Meet link unavailable: ${conferencing?.error ?? 'unknown error'}`
      } else if (conferencing?.type === 'teams' && conferencing?.status === 'success' && conferencing?.conferenceLink) {
        descriptionText = 'Event updated and Microsoft Teams link created.'
      } else if (conferencing?.type === 'teams' && conferencing?.status === 'failed') {
        descriptionText = `Event updated. Teams link unavailable: ${conferencing?.error ?? 'unknown error'}`
      }

      if (conferenceChoice === 'zoom') {
        descriptionText = conferencing?.status === 'success' ? 'Zoom link added.' : conferencing?.error
      }
      const conferencingFailed = conferencing?.status === 'failed'
      toast({
        title: conferencingFailed ? 'Saved without meeting link' : 'Saved',
        description: descriptionText,
        ...(conferencingFailed ? { variant: 'destructive' as const } : {}),
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Save failed'))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <div className="space-y-3 py-2">

        <div className="space-y-1">
          <Label className="text-xs">Title</Label>
          <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Event title" />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-1 space-y-1">
            <Label className="text-xs">Start date</Label>
            <Input type="date" value={date} onChange={e => changeStart(e.target.value, startTime)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">End date</Label>
            <Input type="date" value={endDate} min={date} onChange={e => setEndDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Start</Label>
            <Input type="time" value={startTime} onChange={e => changeStart(date, e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">End</Label>
            <Input type="time" value={endTime} onChange={e => setEndTime(e.target.value)} />
          </div>
        </div>

        <div className="space-y-1">
          <Label className="text-xs flex items-center gap-1.5"><MapPin className="h-3 w-3" /> Location</Label>
          <Input value={location} onChange={e => setLocation(e.target.value)} placeholder="Add location (optional)" />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Description</Label>
          <Textarea
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Add description (optional)"
            rows={3}
            className="resize-none"
          />
        </div>

        <div className="flex items-center gap-3">
          <Label className="text-xs">Color</Label>
          <input
            type="color"
            value={color || '#3b82f6'}
            onChange={e => setColor(e.target.value)}
            className="h-8 w-8 rounded cursor-pointer border border-border"
          />
          {color && (
            <button type="button" onClick={() => setColor('')} className="text-xs text-muted-foreground hover:text-foreground">
              Clear
            </button>
          )}
        </div>

        {!event.shared_calendar_id && (
          <VideoMeetingPicker value={conferenceChoice} onChange={setConferenceChoice} />
        )}
        {currentConferenceHref && <p className="text-xs text-muted-foreground">
          Keep the current {currentConferenceLabel} link by leaving the selection empty.
        </p>}
      </div>

      <EventSaveFeedback error={error} saving={saving} onOverride={() => handleSave(true)} />
      <DialogFooter className="gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} className="gap-1.5">
          <X className="h-3.5 w-3.5" /> Cancel
        </Button>
        <Button size="sm" onClick={() => handleSave()} disabled={saving} className="gap-1.5">
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          Save changes
        </Button>
      </DialogFooter>
    </>
  )
}

// ── Main dialog ───────────────────────────────────────────────────────────────

export function EventDetailsDialog({
  isOpen,
  onClose,
  event,
  onDeleted,
  onUpdated,
}: EventDetailsDialogProps) {
  const [mode, setMode] = useState<'view' | 'edit'>('view')
  const [deleting, setDeleting] = useState(false)

  const handleClose = () => {
    setMode('view')
    onClose()
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      const res = await fetch(`/api/events?id=${event.id}`, {
        method: 'DELETE',
        credentials: 'include',
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? 'Delete failed')
      }
      toast({ title: 'Deleted', description: `"${event.title}" removed.` })
      handleClose()
      onDeleted?.()
    } catch (err) {
      toast({
        title: 'Error',
        description: err instanceof Error ? err.message : 'Could not delete event.',
        variant: 'destructive',
      })
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{mode === 'edit' ? 'Edit Event' : 'Event Details'}</DialogTitle>
          <DialogDescription>
            {mode === 'edit' ? 'Update the event details and save your changes.' : 'Review event timing, course context, and details.'}
          </DialogDescription>
        </DialogHeader>

        {mode === 'view' ? (
          <ViewMode
            event={event}
            onEdit={() => setMode('edit')}
            onDelete={handleDelete}
            onClose={handleClose}
            deleting={deleting}
          />
        ) : (
          <EditMode
            event={event}
            onSaved={() => { handleClose(); onUpdated?.() }}
            onCancel={() => setMode('view')}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
