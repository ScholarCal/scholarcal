import { markdownToNoteDocument, noteDocumentToPlainText } from '@/lib/notes/document'
import { groupLectureNotes, hasLectureNotes, isMissingLiveInsightsTable, renderLectureNotes, type LectureNotes } from '@/lib/meetings/lectureNotes'
import { chunkText, chunkTranscript, type TranscriptSegment } from './chunker'
import {
  meetingPeople,
  normalizeParticipants,
  peopleHeaderLines,
  type MeetingActionItemLite,
  type MeetingParticipant,
} from './people'
import type { KnowledgeDocument, KnowledgeSourceType } from './types'

/**
 * Source adapters: how each kind of owner data becomes a KnowledgeDocument.
 *
 * One adapter per source type behind a registry, so a new source (e.g. tasks)
 * is a new adapter, not an edit to the indexer. Every query is owner-filtered
 * explicitly — these run on the service-role client where RLS is off.
 */

export type Db = any

export interface KnowledgeSourceAdapter {
  readonly sourceType: KnowledgeSourceType
  /** Documents for the given ids; ids missing from the map (or null) no longer exist. */
  loadMany(db: Db, userId: string, sourceIds: string[]): Promise<Map<string, KnowledgeDocument | null>>
  /** Every live source id the owner has, for backfill. */
  listSourceIds(db: Db, userId: string): Promise<string[]>
}

const PAGE = 1000
const IN_BATCH = 100

/**
 * Read every page of an owner-scoped, stably ordered select.
 *
 * PostgREST may cap a response below the requested range (`max_rows`), so a
 * short page does not mean the end: the next page starts after the rows that
 * actually arrived, and only an empty page ends the read.
 */
export async function selectAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = PAGE,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ;) {
    const { data, error } = await build(from, from + pageSize - 1)
    if (error) throw new Error(error.message)
    const page = data ?? []
    if (page.length === 0) return rows
    rows.push(...page)
    from += page.length
  }
}

function inBatches<T>(items: T[], size = IN_BATCH): T[][] {
  const batches: T[][] = []
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size))
  return batches
}

function dateLabel(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
}

function headerFor(kind: string, title: string, iso: string | null | undefined): string {
  const date = dateLabel(iso)
  return `${kind}: ${title}${date ? ` (${date})` : ''}`
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => (typeof item === 'string' ? item : item && typeof item === 'object'
      ? String((item as Record<string, unknown>).text ?? (item as Record<string, unknown>).title ?? '')
      : ''))
    .map((item) => item.trim())
    .filter(Boolean)
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function uuids(ids: string[]): string[] {
  return ids.filter((id) => UUID_RE.test(id))
}

type MeetingSessionRow = {
  id: string
  title: string | null
  started_at: string | null
  deleted_at: string | null
  participants?: unknown
}

async function loadLiveMeetings(db: Db, userId: string, meetingIds: string[]): Promise<Map<string, MeetingSessionRow>> {
  const sessions = new Map<string, MeetingSessionRow>()
  for (const batch of inBatches(uuids(meetingIds))) {
    const { data, error } = await db
      .from('meeting_sessions')
      .select('id,title,started_at,deleted_at,participants')
      .eq('user_id', userId)
      .in('id', batch)
    if (error) throw new Error(error.message)
    for (const row of (data ?? []) as MeetingSessionRow[]) {
      if (!row.deleted_at) sessions.set(row.id, row)
    }
  }
  return sessions
}

async function listLiveMeetingIds(db: Db, userId: string): Promise<string[]> {
  const rows = await selectAll<{ id: string }>((from, to) => db
    .from('meeting_sessions')
    .select('id')
    .eq('user_id', userId)
    .is('deleted_at', null)
    .order('id')
    .range(from, to))
  return rows.map((row) => row.id)
}

// ---------------------------------------------------------------------------

type SummaryRow = {
  meeting_id: string
  headline: string | null
  summary_markdown: string | null
  decisions: unknown
  risks: unknown
}

type ActionItemRow = MeetingActionItemLite & { meeting_id: string }

/** One action item as a line: "Owner: task (due 2026-11-20)". */
export function renderActionItem(item: MeetingActionItemLite): string {
  const task = item.task?.trim()
  if (!task) return ''
  const owner = item.owner_name?.trim() || item.owner_email?.trim()
  const due = dateLabel(item.due_at)
  const status = item.status && !['open', 'pending', 'todo'].includes(String(item.status)) ? String(item.status) : null
  const notes = [due ? `due ${due}` : null, status].filter(Boolean).join(', ')
  return `${owner ? `${owner}: ` : ''}${task}${notes ? ` (${notes})` : ''}`
}

export function renderMeetingSummary(summary: SummaryRow, actionItems: MeetingActionItemLite[] = []): string {
  const parts: string[] = []
  if (summary.headline?.trim()) parts.push(summary.headline.trim())
  if (summary.summary_markdown?.trim()) parts.push(summary.summary_markdown.trim())
  const decisions = stringList(summary.decisions)
  if (decisions.length) parts.push(`Decisions:\n${decisions.map((item) => `- ${item}`).join('\n')}`)
  const risks = stringList(summary.risks)
  if (risks.length) parts.push(`Risks:\n${risks.map((item) => `- ${item}`).join('\n')}`)
  const items = actionItems.map(renderActionItem).filter(Boolean)
  if (items.length) parts.push(`Action items:\n${items.map((item) => `- ${item}`).join('\n')}`)
  return parts.join('\n\n')
}

async function loadSummaries(db: Db, userId: string, meetingIds: string[]): Promise<Map<string, SummaryRow>> {
  const summaries = new Map<string, SummaryRow>()
  for (const batch of inBatches(uuids(meetingIds))) {
    const { data, error } = await db
      .from('meeting_summaries')
      .select('meeting_id,headline,summary_markdown,decisions,risks')
      .eq('user_id', userId)
      .in('meeting_id', batch)
    if (error) throw new Error(error.message)
    for (const row of (data ?? []) as SummaryRow[]) summaries.set(row.meeting_id, row)
  }
  return summaries
}

async function loadActionItems(db: Db, userId: string, meetingIds: string[]): Promise<Map<string, ActionItemRow[]>> {
  const byMeeting = new Map<string, ActionItemRow[]>()
  for (const batch of inBatches(uuids(meetingIds))) {
    // Item counts are not bounded by the batch size: page past the API row cap.
    const data = await selectAll<ActionItemRow>((from, to) => db
      .from('meeting_action_items')
      .select('meeting_id,owner_name,owner_email,task,due_at,status')
      .eq('user_id', userId)
      .in('meeting_id', batch)
      .order('created_at')
      .order('id')
      .range(from, to))
    for (const row of data) {
      const list = byMeeting.get(row.meeting_id) ?? []
      list.push(row)
      byMeeting.set(row.meeting_id, list)
    }
  }
  return byMeeting
}

type LiveInsightRow = {
  meeting_id: string
  kind: 'question' | 'insight' | 'topic' | 'answer'
  text: string
  answer: string | null
  transcript_ms: number | null
  created_at: string | null
}

/**
 * Until migration 20261120150000 is applied, meeting_live_insights does not
 * exist; summaries must keep indexing, so that one error reads as no notes.
 */
async function withoutLiveInsightsTable<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read()
  } catch (error) {
    if (isMissingLiveInsightsTable(error instanceof Error ? error.message : String(error))) return []
    throw error
  }
}

/**
 * MTG-028: questions (with answers), key topics and insights captured live,
 * grouped per meeting the same way the meeting view shows them.
 */
async function loadLiveNotes(db: Db, userId: string, meetingIds: string[]): Promise<Map<string, LectureNotes>> {
  const rowsByMeeting = new Map<string, LiveInsightRow[]>()
  for (const batch of inBatches(uuids(meetingIds))) {
    const data = await withoutLiveInsightsTable<LiveInsightRow>(() => selectAll<LiveInsightRow>((from, to) => db
      .from('meeting_live_insights')
      .select('meeting_id,kind,text,answer,transcript_ms,created_at')
      .eq('user_id', userId)
      .in('meeting_id', batch)
      .order('created_at')
      .order('id')
      .range(from, to)))
    for (const row of data) {
      const list = rowsByMeeting.get(row.meeting_id) ?? []
      list.push(row)
      rowsByMeeting.set(row.meeting_id, list)
    }
  }
  const notes = new Map<string, LectureNotes>()
  for (const [meetingId, rows] of rowsByMeeting) {
    const grouped = groupLectureNotes(rows)
    if (hasLectureNotes(grouped)) notes.set(meetingId, grouped)
  }
  return notes
}

/** Who a meeting involved, for chunk metadata and headers (KNW-006). */
export type MeetingPeopleContext = { participants: MeetingParticipant[]; people: string[] }

function peopleContext(
  session: MeetingSessionRow,
  summary: SummaryRow | undefined,
  actionItems: MeetingActionItemLite[],
): MeetingPeopleContext {
  const participants = normalizeParticipants(session.participants)
  const summaryText = summary ? renderMeetingSummary(summary) : ''
  return { participants, people: meetingPeople({ participants, actionItems, summaryText }) }
}

function meetingHeader(kind: string, title: string, iso: string | null | undefined, context: MeetingPeopleContext): string {
  return [headerFor(kind, title, iso), ...peopleHeaderLines(context.participants, context.people)].join('\n')
}

function peopleMetadata(context: MeetingPeopleContext): Record<string, unknown> {
  return {
    ...(context.participants.length ? { participants: context.participants } : {}),
    ...(context.people.length ? { people: context.people } : {}),
  }
}

export class MeetingSummarySource implements KnowledgeSourceAdapter {
  readonly sourceType = 'meeting_summary' as const

  async loadMany(db: Db, userId: string, sourceIds: string[]) {
    const out = new Map<string, KnowledgeDocument | null>()
    const sessions = await loadLiveMeetings(db, userId, sourceIds)
    const summaries = await loadSummaries(db, userId, [...sessions.keys()])
    // MTG-028: live lecture notes are part of this document, so a meeting
    // with notes but no summary yet (still processing, or failed) is indexed too.
    const liveNotes = await loadLiveNotes(db, userId, [...sessions.keys()])
    const actionItems = await loadActionItems(db, userId, [...summaries.keys()])
    for (const [meetingId, session] of sessions) {
      const summary = summaries.get(meetingId)
      const notes = liveNotes.get(meetingId)
      if (!summary && !notes) continue
      const items = actionItems.get(meetingId) ?? []
      const context = peopleContext(session, summary, items)
      const title = summary?.headline?.trim() || session.title?.trim() || 'Meeting'
      const body = [summary ? renderMeetingSummary(summary, items) : '', notes ? renderLectureNotes(notes) : '']
        .filter(Boolean)
        .join('\n\n')
      if (!body.trim()) continue
      out.set(meetingId, {
        sourceType: this.sourceType,
        sourceId: meetingId,
        title,
        occurredAt: session.started_at,
        metadata: {
          title,
          meeting_id: meetingId,
          meeting_title: session.title,
          started_at: session.started_at,
          ...peopleMetadata(context),
        },
        chunks: chunkText(body, meetingHeader('Meeting summary', title, session.started_at, context)).map((content) => ({ content })),
      })
    }
    for (const id of sourceIds) if (!out.has(id)) out.set(id, null)
    return out
  }

  async listSourceIds(db: Db, userId: string) {
    const live = new Set(await listLiveMeetingIds(db, userId))
    const rows = await selectAll<{ meeting_id: string }>((from, to) => db
      .from('meeting_summaries')
      .select('meeting_id')
      .eq('user_id', userId)
      .order('meeting_id')
      .range(from, to))
    // MTG-028: meetings that only have live notes so far.
    const noteRows = await withoutLiveInsightsTable<{ meeting_id: string; id: string }>(() => selectAll<{ meeting_id: string; id: string }>((from, to) => db
      .from('meeting_live_insights')
      .select('meeting_id,id')
      .eq('user_id', userId)
      .order('meeting_id')
      .order('id')
      .range(from, to)))
    const ids = new Set([...rows, ...noteRows].map((row) => row.meeting_id))
    return [...ids].filter((id) => live.has(id))
  }
}

// ---------------------------------------------------------------------------

type SegmentRow = TranscriptSegment & { meeting_id: string }

export class MeetingTranscriptSource implements KnowledgeSourceAdapter {
  readonly sourceType = 'meeting_transcript' as const

  async loadMany(db: Db, userId: string, sourceIds: string[]) {
    const out = new Map<string, KnowledgeDocument | null>()
    const sessions = await loadLiveMeetings(db, userId, sourceIds)
    // People named in a meeting's summary and action items label its transcript too.
    const summaries = await loadSummaries(db, userId, [...sessions.keys()])
    const actionItems = await loadActionItems(db, userId, [...sessions.keys()])
    // Few meetings per request: a long meeting alone can be thousands of segments.
    for (const batch of inBatches([...sessions.keys()], 10)) {
      const segments = await selectAll<SegmentRow>((from, to) => db
        .from('meeting_transcript_segments')
        .select('meeting_id,segment_index,started_at_ms,ended_at_ms,speaker_label,text')
        .eq('user_id', userId)
        .in('meeting_id', batch)
        .order('meeting_id')
        .order('segment_index')
        .range(from, to))
      const byMeeting = new Map<string, SegmentRow[]>()
      for (const segment of segments) {
        const list = byMeeting.get(segment.meeting_id) ?? []
        list.push(segment)
        byMeeting.set(segment.meeting_id, list)
      }
      for (const [meetingId, rows] of byMeeting) {
        const session = sessions.get(meetingId)!
        const title = session.title?.trim() || 'Meeting'
        const context = peopleContext(session, summaries.get(meetingId), actionItems.get(meetingId) ?? [])
        const chunks = chunkTranscript(rows, meetingHeader('Meeting transcript', title, session.started_at, context))
        if (chunks.length === 0) continue
        out.set(meetingId, {
          sourceType: this.sourceType,
          sourceId: meetingId,
          title,
          occurredAt: session.started_at,
          metadata: { title, meeting_id: meetingId, started_at: session.started_at, ...peopleMetadata(context) },
          chunks: chunks.map((chunk) => ({
            content: chunk.content,
            metadata: {
              start_ms: chunk.startMs,
              end_ms: chunk.endMs,
              segment_from: chunk.fromSegment,
              segment_to: chunk.toSegment,
            },
          })),
        })
      }
    }
    for (const id of sourceIds) if (!out.has(id)) out.set(id, null)
    return out
  }

  async listSourceIds(db: Db, userId: string) {
    // Meetings without segments load as null and simply produce no chunks.
    return listLiveMeetingIds(db, userId)
  }
}

// ---------------------------------------------------------------------------

type NoteRowLite = {
  id: string
  title: string | null
  plain_text: string | null
  meeting_id: string | null
  occurred_at: string | null
  updated_at: string | null
  course_name: string | null
  tags: string[] | null
  archived_at: string | null
}

const MEETING_ARTIFACT_HEADINGS = ['decisions', 'risks', 'recommendations', 'action items']

function comparable(line: string): string {
  return line
    .toLowerCase()
    .replace(/^[\s\-*•\d.)[\]x]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A meeting's note has its summary, decisions and risks appended to it
 * (lib/meetings/meetingNote.ts). Those are already indexed as the meeting
 * summary, so only what the note adds — the owner's own typing, plus
 * recommendations and action items — is indexed for the note.
 */
export function stripMeetingSummaryFromNote(
  plainText: string,
  summary: Pick<SummaryRow, 'summary_markdown' | 'decisions' | 'risks'> | null,
): string {
  if (!summary) return plainText
  const known = new Set<string>(MEETING_ARTIFACT_HEADINGS)
  const summaryText = summary.summary_markdown?.trim()
    ? noteDocumentToPlainText(markdownToNoteDocument(summary.summary_markdown))
    : ''
  for (const line of summaryText.split('\n')) {
    const key = comparable(line)
    if (key) known.add(key)
  }
  for (const item of [...stringList(summary.decisions), ...stringList(summary.risks)]) {
    const key = comparable(item)
    if (key) known.add(key)
  }
  return plainText
    .split('\n')
    .filter((line) => {
      const key = comparable(line)
      return !key || !known.has(key)
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Under this, a meeting note holds nothing beyond the meeting itself. */
const MIN_MEETING_NOTE_CHARS = 40

export class NoteSource implements KnowledgeSourceAdapter {
  readonly sourceType = 'note' as const

  async loadMany(db: Db, userId: string, sourceIds: string[]) {
    const out = new Map<string, KnowledgeDocument | null>()
    for (const batch of inBatches(uuids(sourceIds))) {
      const { data, error } = await db
        .from('notes')
        .select('id,title,plain_text,meeting_id,occurred_at,updated_at,course_name,tags,archived_at')
        .eq('user_id', userId)
        .is('deleted_at', null)
        .in('id', batch)
      if (error) throw new Error(error.message)
      const notes = (data ?? []) as NoteRowLite[]
      const meetingIds = [...new Set(notes.map((note) => note.meeting_id).filter(Boolean))] as string[]
      const summaries = new Map<string, SummaryRow>()
      if (meetingIds.length) {
        const { data: summaryRows, error: summaryError } = await db
          .from('meeting_summaries')
          .select('meeting_id,headline,summary_markdown,decisions,risks')
          .eq('user_id', userId)
          .in('meeting_id', meetingIds)
        if (summaryError) throw new Error(summaryError.message)
        for (const row of (summaryRows ?? []) as SummaryRow[]) summaries.set(row.meeting_id, row)
      }
      for (const note of notes) {
        const title = note.title?.trim() || 'Untitled note'
        const occurredAt = note.occurred_at ?? note.updated_at
        let body = note.plain_text ?? ''
        if (note.meeting_id) {
          body = stripMeetingSummaryFromNote(body, summaries.get(note.meeting_id) ?? null)
          if (body.length < MIN_MEETING_NOTE_CHARS) body = ''
        }
        const chunks = chunkText(body, headerFor('Note', title, occurredAt)).map((content) => ({ content }))
        out.set(note.id, chunks.length === 0 ? null : {
          sourceType: this.sourceType,
          sourceId: note.id,
          title,
          occurredAt,
          metadata: {
            title,
            note_id: note.id,
            ...(note.meeting_id ? { meeting_id: note.meeting_id } : {}),
            ...(note.course_name ? { course_name: note.course_name } : {}),
            ...(note.tags?.length ? { tags: note.tags } : {}),
            archived: Boolean(note.archived_at),
          },
          chunks,
        })
      }
    }
    for (const id of sourceIds) if (!out.has(id)) out.set(id, null)
    return out
  }

  async listSourceIds(db: Db, userId: string) {
    const rows = await selectAll<{ id: string }>((from, to) => db
      .from('notes')
      .select('id')
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('id')
      .range(from, to))
    return rows.map((row) => row.id)
  }
}

// ---------------------------------------------------------------------------

type EventRow = {
  id: string
  title: string | null
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  status: string | null
  all_day: boolean | null
  kind: string | null
  shared_calendar_id: string | null
}

const INACTIVE_EVENT_STATUSES = new Set(['canceled', 'cancelled'])

/**
 * Shared calendars the user can read right now: ones they own, plus ones they
 * are an accepted member of — the rule lib/sharedCalendars/access.ts applies.
 */
export async function readableSharedCalendarIds(db: Db, userId: string): Promise<Set<string>> {
  const ids = new Set<string>()
  const { data: owned, error: ownedError } = await db
    .from('shared_calendars')
    .select('id')
    .eq('owner_id', userId)
  if (ownedError) throw new Error(ownedError.message)
  for (const row of (owned ?? []) as Array<{ id: string }>) ids.add(row.id)
  const { data: memberships, error: membershipError } = await db
    .from('shared_calendar_members')
    .select('calendar_id,accepted_at')
    .eq('user_id', userId)
  if (membershipError) throw new Error(membershipError.message)
  for (const row of (memberships ?? []) as Array<{ calendar_id: string; accepted_at: string | null }>) {
    if (row.accepted_at) ids.add(row.calendar_id)
  }
  return ids
}

/**
 * An owner's event is indexable only while they can read it: a personal event
 * always, a shared-calendar event only while they own or are an accepted
 * member of that calendar (a creator who left keeps `user_id` on the row).
 */
async function filterReadableEvents<T extends { shared_calendar_id: string | null }>(db: Db, userId: string, events: T[]): Promise<T[]> {
  if (!events.some((event) => event.shared_calendar_id)) return events
  const readable = await readableSharedCalendarIds(db, userId)
  return events.filter((event) => !event.shared_calendar_id || readable.has(event.shared_calendar_id))
}

/** Of these calendar-event ids, the ones the owner can currently read. */
export async function readableCalendarEventIds(db: Db, userId: string, eventIds: string[]): Promise<Set<string>> {
  const rows: Array<{ id: string; shared_calendar_id: string | null }> = []
  for (const batch of inBatches(uuids([...new Set(eventIds)]))) {
    const { data, error } = await db
      .from('user_events')
      .select('id,shared_calendar_id')
      .eq('user_id', userId)
      .in('id', batch)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as typeof rows))
  }
  return new Set((await filterReadableEvents(db, userId, rows)).map((row) => row.id))
}
const MAX_EVENT_DESCRIPTION_CHARS = 4_000

export function renderCalendarEvent(event: EventRow): string {
  const lines = [
    `Calendar event: ${event.title?.trim() || 'Untitled event'}`,
    `When: ${event.start_time} to ${event.end_time}${event.all_day ? ' (all day)' : ''}`,
  ]
  if (event.location?.trim()) lines.push(`Location: ${event.location.trim()}`)
  if (event.status && event.status !== 'confirmed' && event.status !== 'scheduled') lines.push(`Status: ${event.status}`)
  const description = event.description?.trim()
  if (description) lines.push('', description.slice(0, MAX_EVENT_DESCRIPTION_CHARS))
  return lines.join('\n')
}

export class CalendarEventSource implements KnowledgeSourceAdapter {
  readonly sourceType = 'calendar_event' as const

  async loadMany(db: Db, userId: string, sourceIds: string[]) {
    const out = new Map<string, KnowledgeDocument | null>()
    for (const batch of inBatches(uuids(sourceIds))) {
      const { data, error } = await db
        .from('user_events')
        .select('id,title,description,location,start_time,end_time,status,all_day,kind,shared_calendar_id')
        .eq('user_id', userId)
        .in('id', batch)
      if (error) throw new Error(error.message)
      // Events in a shared calendar the owner no longer belongs to are gone too.
      for (const event of await filterReadableEvents(db, userId, (data ?? []) as EventRow[])) {
        // Canceled = gone: its chunks are deleted (KNW-003).
        if (INACTIVE_EVENT_STATUSES.has(String(event.status ?? '').toLowerCase())) continue
        const title = event.title?.trim() || 'Untitled event'
        out.set(event.id, {
          sourceType: this.sourceType,
          sourceId: event.id,
          title,
          occurredAt: event.start_time,
          metadata: {
            title,
            event_id: event.id,
            start_time: event.start_time,
            end_time: event.end_time,
            ...(event.location ? { location: event.location } : {}),
            ...(event.kind ? { kind: event.kind } : {}),
            ...(event.shared_calendar_id ? { calendar_id: event.shared_calendar_id } : {}),
          },
          chunks: [{ content: renderCalendarEvent(event) }],
        })
      }
    }
    for (const id of sourceIds) if (!out.has(id)) out.set(id, null)
    return out
  }

  async listSourceIds(db: Db, userId: string) {
    const rows = await selectAll<{ id: string; shared_calendar_id: string | null }>((from, to) => db
      .from('user_events')
      .select('id,shared_calendar_id')
      .eq('user_id', userId)
      .not('status', 'in', '(canceled,cancelled)')
      .order('id')
      .range(from, to))
    return (await filterReadableEvents(db, userId, rows)).map((row) => row.id)
  }
}

// ---------------------------------------------------------------------------

/**
 * Email = what ScholarCal stores: `sent_emails` (everything sent through it,
 * subject + body preview) and `inbox_messages` (the provider inbox sync's
 * cached headers/snippets/previews). Provider mailboxes are not crawled: the
 * index covers exactly what the app already persists, and fills in as the
 * inbox sync writes rows (its upserts fire the enqueue triggers).
 */
export const SENT_PREFIX = 'sent:'
export const INBOX_PREFIX = 'inbox:'

type SentRow = {
  id: string
  provider: string | null
  recipient_to: string[] | null
  recipient_cc: string[] | null
  subject: string | null
  body_preview: string | null
  sent_at: string | null
}

type InboxRow = {
  id: string
  provider: string | null
  thread_id: string | null
  from_email: string | null
  from_name: string | null
  to_emails: string[] | null
  subject: string | null
  snippet: string | null
  body_preview: string | null
  ai_summary: string | null
  received_at: string | null
  is_stale: boolean | null
}

export class EmailSource implements KnowledgeSourceAdapter {
  readonly sourceType = 'email' as const

  async loadMany(db: Db, userId: string, sourceIds: string[]) {
    const out = new Map<string, KnowledgeDocument | null>()
    const sentIds = sourceIds.filter((id) => id.startsWith(SENT_PREFIX)).map((id) => id.slice(SENT_PREFIX.length))
    const inboxIds = sourceIds.filter((id) => id.startsWith(INBOX_PREFIX)).map((id) => id.slice(INBOX_PREFIX.length))

    for (const batch of inBatches(uuids(sentIds))) {
      const { data, error } = await db
        .from('sent_emails')
        .select('id,provider,recipient_to,recipient_cc,subject,body_preview,sent_at')
        .eq('user_id', userId)
        .in('id', batch)
      if (error) throw new Error(error.message)
      for (const row of (data ?? []) as SentRow[]) {
        const title = row.subject?.trim() || '(no subject)'
        const to = [...(row.recipient_to ?? []), ...(row.recipient_cc ?? [])].join(', ')
        const body = [`To: ${to}`, row.body_preview?.trim() ?? ''].filter(Boolean).join('\n\n')
        const sourceId = `${SENT_PREFIX}${row.id}`
        out.set(sourceId, {
          sourceType: this.sourceType,
          sourceId,
          title,
          occurredAt: row.sent_at,
          metadata: { title, mailbox: 'sent', email_id: row.id, provider: row.provider, to: row.recipient_to ?? [] },
          chunks: chunkText(body, headerFor('Sent email', title, row.sent_at)).map((content) => ({ content })),
        })
      }
    }

    for (const batch of inBatches(uuids(inboxIds))) {
      const { data, error } = await db
        .from('inbox_messages')
        .select('id,provider,thread_id,from_email,from_name,to_emails,subject,snippet,body_preview,ai_summary,received_at,is_stale')
        .eq('user_id', userId)
        .in('id', batch)
      if (error) throw new Error(error.message)
      for (const row of (data ?? []) as InboxRow[]) {
        if (row.is_stale) continue
        const title = row.subject?.trim() || '(no subject)'
        const from = row.from_name ? `${row.from_name} <${row.from_email ?? ''}>` : row.from_email ?? ''
        const preview = row.body_preview?.trim() || row.snippet?.trim() || ''
        const body = [
          `From: ${from}`,
          row.to_emails?.length ? `To: ${row.to_emails.join(', ')}` : '',
          row.ai_summary?.trim() ? `Summary: ${row.ai_summary.trim()}` : '',
          preview,
        ].filter(Boolean).join('\n\n')
        const sourceId = `${INBOX_PREFIX}${row.id}`
        out.set(sourceId, {
          sourceType: this.sourceType,
          sourceId,
          title,
          occurredAt: row.received_at,
          metadata: {
            title,
            mailbox: 'inbox',
            email_id: row.id,
            provider: row.provider,
            from: row.from_email,
            ...(row.thread_id ? { thread_id: row.thread_id } : {}),
          },
          chunks: chunkText(body, headerFor('Email', title, row.received_at)).map((content) => ({ content })),
        })
      }
    }

    for (const id of sourceIds) if (!out.has(id)) out.set(id, null)
    return out
  }

  async listSourceIds(db: Db, userId: string) {
    const sent = await selectAll<{ id: string }>((from, to) => db
      .from('sent_emails').select('id').eq('user_id', userId).order('id').range(from, to))
    const inbox = await selectAll<{ id: string }>((from, to) => db
      .from('inbox_messages').select('id').eq('user_id', userId).order('id').range(from, to))
    return [
      ...sent.map((row) => `${SENT_PREFIX}${row.id}`),
      ...inbox.map((row) => `${INBOX_PREFIX}${row.id}`),
    ]
  }
}

// ---------------------------------------------------------------------------

export type KnowledgeSourceRegistry = Record<KnowledgeSourceType, KnowledgeSourceAdapter>

export function createDefaultSourceRegistry(): KnowledgeSourceRegistry {
  return {
    meeting_summary: new MeetingSummarySource(),
    meeting_transcript: new MeetingTranscriptSource(),
    note: new NoteSource(),
    calendar_event: new CalendarEventSource(),
    email: new EmailSource(),
  }
}
