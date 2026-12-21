import React, { useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Loader2, PenLine } from 'lucide-react'
import { LectureNotesSection } from './LectureNotesSection'
import type { LectureNotes } from '@/lib/meetings/lectureNotes'

export type MeetingViewData = {
  id: string
  title: string
  status: 'recording' | 'processing' | 'completed' | 'failed' | string
  started_at: string
  metadata?: {
    kind?: string
    content_origin?: string
    import_provider?: string
    course_name?: string | null
  } | null
  summary?: { summary_markdown?: string | null } | null
  /** The note holding the editable, LaTeX-rendering copy of this summary. */
  note_id?: string | null
  transcript_text?: string | null
  transcript_segments?: number
  recommendations?: Array<{ id: number; text: string; item_type: string }>
  action_items?: Array<{ id: string; task: string; status?: string }>
  /** MTG-028: questions (with answers), key topics and insights saved live. */
  lecture_notes?: LectureNotes | null
}

export function MeetingsView({
  meetings,
  selectedMeetingId,
  onSelectMeeting,
  meetingsEnabled,
  onDraftFollowUp,
  onSendFollowUp,
  followUpRecipients,
  onFollowUpRecipientsChange,
  canShowMore,
  onShowMore,
  loadingMore,
  hideFailed,
  onHideFailedChange,
}: {
  meetings: MeetingViewData[]
  selectedMeetingId: string | null
  onSelectMeeting: (id: string) => void
  meetingsEnabled: boolean
  onDraftFollowUp?: (meetingId: string) => void
  onSendFollowUp?: (meetingId: string, recipients: string[]) => void
  followUpRecipients?: string
  onFollowUpRecipientsChange?: (value: string) => void
  canShowMore?: boolean
  onShowMore?: () => void
  loadingMore?: boolean
  hideFailed?: boolean
  onHideFailedChange?: (value: boolean) => void
}) {
  const selected = meetings.find((m) => m.id === selectedMeetingId) ?? null
  const selectedIsLectureNote = selected?.metadata?.kind === 'lecture_note'
  const [reprocessing, setReprocessing] = useState(false)
  const [activeContentTab, setActiveContentTab] = useState<'summary' | 'transcript'>('summary')

  useEffect(() => {
    setActiveContentTab('summary')
  }, [selectedMeetingId])

  const handleReprocess = useCallback(async () => {
    if (!selected) return
    setReprocessing(true)
    try {
      await fetch(`/api/meetings/${selected.id}/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ generate_summary: true, generate_recommendations: true }),
      })
    } catch {
      // silent
    } finally {
      setReprocessing(false)
    }
  }, [selected])

  const canReprocess = selected?.status === 'processing' || selected?.status === 'failed'

  return (
    <div className="grid gap-4 md:grid-cols-[280px_1fr]">
      <div className="rounded-md border p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-medium">Past sessions</div>
          <Button
            type="button"
            size="sm"
            variant={hideFailed ? 'secondary' : 'outline'}
            className="h-7 px-2 text-xs"
            onClick={() => onHideFailedChange?.(!hideFailed)}
          >
            Hide failed
          </Button>
        </div>
        {meetings.length === 0 ? <p className="text-xs text-muted-foreground">No meeting sessions yet.</p> : null}
        {meetings.map((meeting) => (
          <button key={meeting.id} className="w-full rounded border p-2 text-left hover:bg-muted" onClick={() => onSelectMeeting(meeting.id)}>
            <div className="text-sm font-medium truncate">{meeting.title}</div>
            <div className="mt-1"><StatusBadge status={meeting.status} /></div>
          </button>
        ))}
        {canShowMore ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            disabled={loadingMore}
            onClick={onShowMore}
          >
            {loadingMore ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
            Show more
          </Button>
        ) : null}
      </div>

      <div className="rounded-md border p-4 space-y-4 md:self-start md:sticky md:top-4">
        {!selected ? <p className="text-sm text-muted-foreground">Select a meeting to view details.</p> : (
          <>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">{selected.title}</h3>
              <div className="flex items-center gap-2">
                <StatusBadge status={selected.status} />
                {canReprocess && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    disabled={reprocessing}
                    onClick={handleReprocess}
                  >
                    {reprocessing ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
                    Reprocess
                  </Button>
                )}
              </div>
            </div>

            {(selected.summary?.summary_markdown || selected.transcript_text) ? (
              <section className="space-y-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={activeContentTab === 'summary' ? 'default' : 'outline'}
                    className="h-7 text-xs"
                    onClick={() => setActiveContentTab('summary')}
                  >
                    {selectedIsLectureNote ? 'Notes' : 'Summary'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={activeContentTab === 'transcript' ? 'default' : 'outline'}
                    className="h-7 text-xs"
                    onClick={() => setActiveContentTab('transcript')}
                    disabled={!selected.transcript_text}
                  >
                    Transcript
                  </Button>
                </div>

                {activeContentTab === 'summary' ? (
                  selected.summary?.summary_markdown ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-medium">{selectedIsLectureNote ? 'Lecture notes' : 'Summary'}</h4>
                        {/* The same summary lives on this meeting's note as a real
                            document, where its markdown and LaTeX render and it can
                            be edited. Here it is unavoidably literal text. */}
                        {selected.note_id ? (
                          <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                            <Link href={`/notes?id=${selected.note_id}`}>
                              <PenLine className="mr-1.5 h-3 w-3" />
                              Open in Notes
                            </Link>
                          </Button>
                        ) : null}
                      </div>
                      {selectedIsLectureNote && selected.metadata?.course_name ? (
                        <p className="text-xs text-muted-foreground">{selected.metadata.course_name}</p>
                      ) : null}
                      <p className="text-sm text-muted-foreground whitespace-pre-wrap">{selected.summary.summary_markdown}</p>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">No summary generated yet.</p>
                  )
                ) : (
                  selected.transcript_text ? (
                    <div className="space-y-2">
                      <h4 className="font-medium">Transcript</h4>
                      <p className="text-xs text-muted-foreground">
                        {selected.transcript_segments ?? 0} segment{(selected.transcript_segments ?? 0) === 1 ? '' : 's'}
                      </p>
                      <p className="text-sm text-muted-foreground whitespace-pre-wrap">{selected.transcript_text}</p>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">No transcript available for this meeting yet.</p>
                  )
                )}
              </section>
            ) : null}

            {/* MTG-028: questions, key topics and insights captured live. The
                summary tab of a lecture note is already titled "Lecture notes". */}
            <LectureNotesSection notes={selected.lecture_notes} heading={selectedIsLectureNote ? 'Live notes' : 'Lecture notes'} />

            {(selected.recommendations?.length ?? 0) > 0 ? (
              <section>
                <h4 className="font-medium">Recommendations</h4>
                <ul className="list-disc pl-5 text-sm text-muted-foreground">
                  {selected.recommendations?.map((rec) => <li key={rec.id}>{rec.text}</li>)}
                </ul>
              </section>
            ) : null}

            {(selected.action_items?.length ?? 0) > 0 ? (
              <section>
                <h4 className="font-medium">Action Items</h4>
                <ul className="list-disc pl-5 text-sm text-muted-foreground">
                  {selected.action_items?.map((item) => <li key={item.id}>{item.task}</li>)}
                </ul>
              </section>
            ) : null}

            {meetingsEnabled ? (
              <section className="space-y-2">
                <label className="text-sm font-medium" htmlFor="followUpRecipients">Follow-up recipients</label>
                <Input
                  id="followUpRecipients"
                  name="followUpRecipients"
                  placeholder="name@example.com, teammate@example.com"
                  value={followUpRecipients ?? ''}
                  onChange={(e) => onFollowUpRecipientsChange?.(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => onDraftFollowUp?.(selected.id)}>Draft follow-up</Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      const recipients = String(followUpRecipients ?? '').split(',').map((value) => value.trim()).filter(Boolean)
                      onSendFollowUp?.(selected.id, recipients)
                    }}
                  >
                    Send follow-up
                  </Button>
                </div>
              </section>
            ) : null}
          </>
        )}

        {!meetingsEnabled ? (
          <div className="rounded border border-dashed p-3 text-xs text-muted-foreground space-y-2">
            <p>Meetings API is currently disabled by feature flag.</p>
            <Button size="sm" disabled>Start Recording</Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase()
  const variant = normalized === 'failed' ? 'destructive' : 'secondary'
  return <Badge variant={variant as any}>{normalized}</Badge>
}
