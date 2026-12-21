/**
 * The note a meeting owns.
 *
 * `notes.meeting_id → meeting_sessions(id)` has existed since the notes system
 * was created, indexed and ownership-enforced by trigger, but only the
 * lecture-note import path ever used it. Recorded meetings and YouTube
 * summaries produced a `meeting_summaries` row that was rendered as literal
 * text and could not be edited.
 *
 * So every meeting now gets the same treatment an imported lecture already got:
 * one canonical note, linked by `meeting_id`, holding the summary as a real
 * document — LaTeX rendered, editable, versioned, with a revision checkpoint
 * before anything is added to it.
 *
 * This mirrors `ensureCanonicalNote` in `lib/notes/import.ts` deliberately.
 * That function is the established shape for "find or create the note this
 * thing owns"; the difference here is that the summary arrives *after* the note
 * may already contain the user's own typing, so it is appended rather than used
 * as the note's initial content.
 *
 * **Quota:** creation is metered by the `reserve_note_creation_usage` trigger,
 * which keys off `NEW.user_id` rather than `auth.uid()` — so it fires for every
 * client, service-role included, and nothing at this layer can avoid it. The
 * trigger now exempts notes carrying a `meeting_id`
 * (`20260902120000_exempt_meeting_notes_from_note_quota.sql`), so a capture
 * spends a `meetings_recorded` unit and no `notes_created` unit.
 *
 * That is also why every caller must treat attaching as best-effort. A user at
 * their note limit would otherwise have the trigger raise, the summary write
 * fail, and a meeting that transcribed perfectly well get marked
 * `summary_status: 'failed'` — a note quota breaking meeting capture.
 */

import { normalizeNoteDocument } from '@/lib/notes/document'
import { createNoteSchema, patchNoteSchema } from '@/lib/notes/schema'
import {
  checkpointCanonicalNote,
  createCanonicalNote,
  findCanonicalNoteForMeeting,
  patchCanonicalNote,
  type NoteRow,
} from '@/lib/notes/service'
import {
  appendMeetingToDocument,
  buildMeetingNoteTitle,
  documentContainsSummary,
  type MeetingArtifacts,
} from './meetingNoteDocument'

export type MeetingNoteContext = {
  db: any
  userId: string
  meetingId: string
  title?: string | null
  /** The summary's one-line description, used to title the note. */
  headline?: string | null
  courseName?: string | null
  occurredAt?: string | null
}

/**
 * The note for this meeting, creating it if this is the first time.
 *
 * Created empty on purpose: the point is that the user can type into it while
 * the meeting is still being recorded, before any summary exists.
 */
export async function ensureNoteForMeeting(context: MeetingNoteContext): Promise<NoteRow> {
  const { db, userId, meetingId } = context

  const existing = await findCanonicalNoteForMeeting({ db, userId, meetingId })
  if (existing) return existing

  const input = createNoteSchema.parse({
    title: buildMeetingNoteTitle({
      meetingTitle: context.title,
      headline: context.headline,
      startedAt: context.occurredAt,
    }),
    course_name: context.courseName ?? null,
    meeting_id: meetingId,
    tags: ['meeting'],
    source_provider: 'scholarcal',
    source_metadata: { content_origin: 'user_authored' },
    ...(context.occurredAt ? { occurred_at: context.occurredAt } : {}),
  })

  const created = await createCanonicalNote({ db, userId, input })
  return created.note
}

/**
 * Everything a meeting produced, read back for the note.
 *
 * Deliberately separate from attaching: `processMeetingArtifacts` runs summary,
 * recommendations and action items in sequence, so the note can only be
 * complete once all of them have finished.
 */
export async function loadMeetingArtifacts({
  db,
  userId,
  meetingId,
}: {
  db: any
  userId: string
  meetingId: string
}): Promise<MeetingArtifacts> {
  const [summary, recommendations, actionItems] = await Promise.all([
    db.from('meeting_summaries')
      .select('summary_markdown,decisions,risks')
      .eq('meeting_id', meetingId).eq('user_id', userId).maybeSingle(),
    db.from('meeting_recommendations')
      .select('text,rank')
      .eq('meeting_id', meetingId).eq('user_id', userId),
    db.from('meeting_action_items')
      .select('task,owner_name,due_at')
      .eq('meeting_id', meetingId).eq('user_id', userId),
  ])

  const orderedRecommendations = ((recommendations?.data ?? []) as Array<{ text: string; rank?: number | null }>)
    .slice()
    .sort((left, right) => (left.rank ?? 0) - (right.rank ?? 0))

  return {
    summaryMarkdown: summary?.data?.summary_markdown ?? null,
    decisions: (summary?.data?.decisions ?? []) as string[],
    risks: (summary?.data?.risks ?? []) as string[],
    recommendations: orderedRecommendations,
    actionItems: (actionItems?.data ?? []) as MeetingArtifacts['actionItems'],
  }
}

export type AttachSummaryResult = {
  noteId: string
  /** False when the meeting's content was already present, so nothing was written. */
  appended: boolean
}

/**
 * Put everything a meeting produced into its note.
 *
 * Summary, decisions, risks, recommendations and action items — the full
 * summary, including the decisions and risks that were never rendered anywhere.
 * Not the transcript: that is the raw record rather than the summary, and it
 * stays on the meetings surface where it has its own tab.
 *
 * Never overwrites: a checkpoint is taken first so the insertion can be
 * reverted, and content is appended below whatever is already there.
 * Reprocessing a meeting does not stack duplicate copies.
 */
export async function attachMeetingToNote(
  context: MeetingNoteContext & { artifacts: MeetingArtifacts },
): Promise<AttachSummaryResult> {
  const { db, userId, artifacts } = context

  const note = await ensureNoteForMeeting(context)
  const current = normalizeNoteDocument(note.content_json ?? undefined)

  // The note was created when recording started, before any headline existed,
  // so it is still titled by date. Now that the summary has described what the
  // meeting was about, use that — but only while the title is still the
  // placeholder, never over one the user typed.
  const desiredTitle = buildMeetingNoteTitle({
    meetingTitle: context.title,
    headline: context.headline,
    startedAt: context.occurredAt,
  })
  const titleIsPlaceholder = note.title === buildMeetingNoteTitle({
    meetingTitle: context.title,
    startedAt: context.occurredAt,
  })
  const titleUpdate = titleIsPlaceholder && desiredTitle !== note.title
    ? { title: desiredTitle }
    : {}

  const summaryMarkdown = artifacts.summaryMarkdown?.trim() ?? ''
  const alreadyPresent = summaryMarkdown
    ? documentContainsSummary(current, summaryMarkdown)
    : true

  const next = alreadyPresent ? current : appendMeetingToDocument(current, artifacts)
  if (next === current && Object.keys(titleUpdate).length === 0) {
    return { noteId: note.id, appended: false }
  }

  // Before, not after: a checkpoint taken afterwards would snapshot the state
  // that already includes the summary, which is not what "undo this" means.
  await checkpointCanonicalNote({
    db,
    userId,
    noteId: note.id,
    input: { expected_version: note.version, reason: 'checkpoint' },
  })

  await patchCanonicalNote({
    db,
    userId,
    noteId: note.id,
    input: patchNoteSchema.parse({
      expected_version: note.version,
      content_json: next,
      ...titleUpdate,
    }),
  })

  return { noteId: note.id, appended: true }
}
