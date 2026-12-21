/**
 * Building the note document a meeting owns.
 *
 * The summary was rendered as literal text — `whitespace-pre-wrap` around
 * `summary_markdown` — so its markdown showed as markdown and its LaTeX showed
 * as dollar signs. Notes already solve that: TipTap with KaTeX, versioned, with
 * revision checkpoints. The two only had to be joined, and the schema was
 * already expecting it (`notes.meeting_id` has existed since July).
 *
 * A meeting's summary is more than `summary_markdown`, though. The same
 * artifacts carry decisions, risks, recommendations and action items — the
 * decisions and risks were never rendered anywhere at all — so all of that is
 * composed into one document.
 *
 * The transcript is deliberately not included. It is the raw record rather than
 * the summary, it averages 20k characters here, and it would bury everything
 * worth re-reading under the words that produced it. It stays on the meetings
 * surface, where it has its own tab.
 *
 * The rules this file encodes:
 *
 * 1. **Append, never replace.** The user types into this document during the
 *    lecture. Artifacts arriving after they stop must not overwrite what they
 *    wrote.
 * 2. **Do not append twice.** Reprocessing a meeting regenerates its artifacts,
 *    and a document that accumulates a fresh copy on every retry is worse than
 *    one that never got them.
 *
 * Rule 2 is enforced by looking at the content rather than by storing a marker.
 * The canonical note schema is a strict allowlist — `assertOnlyKeys` on every
 * node and mark — so there is nowhere in the document to record "this part came
 * from the meeting", and `source_metadata` is deliberately not patchable
 * through the notes API. Comparing text needs no extra state, survives the user
 * moving the block around, and cannot corrupt anything if it is ever wrong: the
 * worst outcome is a duplicate section the user deletes.
 */

import {
  markdownToNoteDocument,
  noteDocumentToPlainText,
  type NoteDocument,
  type NoteDocumentNode,
} from '@/lib/notes/document'

export type MeetingArtifacts = {
  summaryMarkdown?: string | null
  decisions?: string[] | null
  risks?: string[] | null
  recommendations?: Array<{ text: string }> | null
  actionItems?: Array<{ task: string; owner_name?: string | null; due_at?: string | null }> | null
}

/** Whitespace and case are not meaningful for "have we already got this". */
function normalizeForComparison(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * A document with nothing in it but an empty paragraph.
 *
 * A note created for a meeting starts this way, and appending after that
 * paragraph would leave the document opening on a blank line.
 */
function isBlankDocument(document: NoteDocument): boolean {
  const blocks = document.content ?? []
  if (blocks.length === 0) return true
  return blocks.every((node) => node.type === 'paragraph' && !noteDocumentToPlainText({
    type: 'doc',
    content: [node],
  } as NoteDocument).trim())
}

function heading(text: string, level = 2): NoteDocumentNode {
  return { type: 'heading', attrs: { level }, content: [{ type: 'text', text }] }
}

function paragraph(text: string): NoteDocumentNode {
  return { type: 'paragraph', content: [{ type: 'text', text }] }
}

function bulletList(items: string[]): NoteDocumentNode {
  return {
    type: 'bulletList',
    content: items.map((item) => ({
      type: 'listItem',
      content: [paragraph(item)],
    })),
  }
}

/** Action items are things to do, so they get checkboxes rather than bullets. */
function taskList(items: Array<{ task: string; owner_name?: string | null; due_at?: string | null }>): NoteDocumentNode {
  return {
    type: 'taskList',
    content: items.map((item) => {
      const parts = [item.task.trim()]
      if (item.owner_name?.trim()) parts.push(`— ${item.owner_name.trim()}`)
      if (item.due_at) {
        const due = new Date(item.due_at)
        if (!Number.isNaN(due.getTime())) {
          parts.push(`(due ${due.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`)
        }
      }
      return {
        type: 'taskItem',
        attrs: { checked: false },
        content: [paragraph(parts.join(' '))],
      }
    }),
  }
}

function nonEmpty(values: readonly (string | null | undefined)[] | null | undefined): string[] {
  return (values ?? []).map((value) => (value ?? '').trim()).filter(Boolean)
}

/**
 * A meeting's summary, in full, as document blocks.
 *
 * Ordered by what a person opening the note wants first: the summary prose,
 * then the things it concluded, then what to do about them.
 */
export function meetingArtifactBlocks(artifacts: MeetingArtifacts): NoteDocumentNode[] {
  const blocks: NoteDocumentNode[] = []

  // No wrapper heading: the summary already opens with its own sections
  // ("## Key Concepts"), and an "AI summary" banner above them only pushes the
  // content down and makes the note read differently from the meetings tab.
  const summary = artifacts.summaryMarkdown?.trim()
  if (summary) {
    blocks.push(...(markdownToNoteDocument(summary).content ?? []))
  }

  const decisions = nonEmpty(artifacts.decisions)
  if (decisions.length > 0) {
    blocks.push(heading('Decisions'), bulletList(decisions))
  }

  const risks = nonEmpty(artifacts.risks)
  if (risks.length > 0) {
    blocks.push(heading('Risks'), bulletList(risks))
  }

  const recommendations = nonEmpty((artifacts.recommendations ?? []).map((item) => item.text))
  if (recommendations.length > 0) {
    blocks.push(heading('Recommendations'), bulletList(recommendations))
  }

  const actionItems = (artifacts.actionItems ?? []).filter((item) => item.task?.trim())
  if (actionItems.length > 0) {
    blocks.push(heading('Action items'), taskList(actionItems))
  }

  return blocks
}

/**
 * Whether this meeting's content is already in the document.
 *
 * Keyed on the summary, which is present for every meeting that produces
 * anything and is the first thing written. Comparing the whole composed body
 * would report "not present" the moment a single action item was added on a
 * later run, and append the entire meeting a second time.
 */
export function documentContainsSummary(document: NoteDocument, summaryMarkdown: string): boolean {
  const summaryText = normalizeForComparison(
    noteDocumentToPlainText(markdownToNoteDocument(summaryMarkdown)),
  )
  if (!summaryText) return true // nothing to add
  return normalizeForComparison(noteDocumentToPlainText(document)).includes(summaryText)
}

/**
 * The document with the meeting's content appended under headings.
 *
 * Returns the original document unchanged when it is already there, so callers
 * can use the identity of the result to decide whether to save.
 */
export function appendMeetingToDocument(
  document: NoteDocument,
  artifacts: MeetingArtifacts,
): NoteDocument {
  const summary = artifacts.summaryMarkdown?.trim() ?? ''
  if (summary && documentContainsSummary(document, summary)) return document

  const blocks = meetingArtifactBlocks(artifacts)
  if (blocks.length === 0) return document

  const existing = isBlankDocument(document) ? [] : (document.content ?? [])
  return { type: 'doc', content: [...existing, ...blocks] }
}

/**
 * Back-compat wrapper for the summary-only path.
 *
 * @deprecated Prefer `appendMeetingToDocument`, which carries the rest of what
 * the meeting produced.
 */
export function appendSummaryToDocument(
  document: NoteDocument,
  summaryMarkdown: string,
): NoteDocument {
  if (!summaryMarkdown.trim()) return document
  return appendMeetingToDocument(document, { summaryMarkdown })
}

const NOTE_TITLE_MAX = 300
/** Auto-generated meeting titles look like "Meeting 8/31/2026, 11:05:06 AM". */
const GENERIC_MEETING_TITLE = /^Meeting \d/

/**
 * Whether a stored headline is a title or a piece of the transcript.
 *
 * When the model's JSON could not be parsed, `buildStructuredSummaryRegex` fell
 * back to `lines[0].slice(0, 120)` — the first thing anybody said, cut off
 * mid-word. One meeting's headline was '$5,900 at a rate of 7%. So when we're
 * talking about annually, which of these formulas am I using? The first one.
 * The fir'. Promoting that to a title would be worse than the date it replaces.
 */
export function looksLikeHeadline(headline: string): boolean {
  const value = headline.trim()
  if (value.length < 8) return false
  // 120 is where the fallback cuts; anything at that length was truncated.
  if (value.length >= 115) return false
  if (!/^[A-Za-z]/.test(value)) return false
  // Real headlines are one phrase. Several sentences means speech.
  if (/[.!?]\s+[A-Z]/.test(value)) return false
  return true
}

/** "8/31/2026" — m/d/y, matching how the meeting titles themselves read. */
function shortDate(value: string | null | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`
}

/**
 * The title a meeting's note gets.
 *
 * Two things have to be true at once. It must say what the meeting was about —
 * a list of "Meeting 8/31/2026, 11:05:06 AM" is unscannable, and the summary
 * already carries a real headline. And it must say when, because a workspace of
 * lecture titles with no dates cannot be read chronologically, which is how
 * course material is actually looked for.
 *
 * So: headline first, date appended. When there is no usable headline the date
 * carries the title on its own.
 */
export function buildMeetingNoteTitle(input: {
  meetingTitle?: string | null
  headline?: string | null
  startedAt?: string | null
}): string {
  const headline = (input.headline ?? '').trim()
  const meetingTitle = (input.meetingTitle ?? '').trim()
  const date = shortDate(input.startedAt)

  const subject = looksLikeHeadline(headline)
    ? headline
    : meetingTitle && !GENERIC_MEETING_TITLE.test(meetingTitle)
      ? meetingTitle
      : null

  if (subject && date) {
    // Do not stamp a date onto a title that already carries one.
    const stamped = subject.includes(date) ? subject : `${subject} — ${date}`
    return stamped.slice(0, NOTE_TITLE_MAX)
  }
  if (subject) return subject.slice(0, NOTE_TITLE_MAX)
  if (date) return `Meeting — ${date}`
  return 'Meeting notes'
}
