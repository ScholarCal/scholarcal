import { describe, expect, it } from 'vitest'

import {
  appendMeetingToDocument,
  appendSummaryToDocument,
  buildMeetingNoteTitle,
  documentContainsSummary,
} from './meetingNoteDocument'
import { noteDocumentToPlainText, normalizeNoteDocument, type NoteDocument } from '@/lib/notes/document'

const EMPTY: NoteDocument = { type: 'doc', content: [{ type: 'paragraph' }] }

function paragraph(text: string) {
  return { type: 'paragraph', content: [{ type: 'text', text }] }
}

function docOf(...texts: string[]): NoteDocument {
  return { type: 'doc', content: texts.map(paragraph) }
}

const SUMMARY = [
  '## Key Concepts',
  '',
  'The derivative is defined as a limit.',
  '',
  '$$',
  "f'(x) = \\lim_{h \\to 0} \\frac{f(x+h) - f(x)}{h}",
  '$$',
].join('\n')

describe('appendSummaryToDocument', () => {
  it('TC-MNT-01: never overwrites what the user typed during the meeting', () => {
    // The summary lands ~30s after the recording stops, by which time the user
    // has been typing into this document for an hour.
    const typed = docOf('ask about the epsilon-delta proof', 'midterm covers ch. 3')
    const result = appendSummaryToDocument(typed, SUMMARY)
    const text = noteDocumentToPlainText(result)

    expect(text).toContain('ask about the epsilon-delta proof')
    expect(text).toContain('midterm covers ch. 3')
    expect(text.indexOf('midterm covers ch. 3')).toBeLessThan(text.indexOf('Key Concepts'))
  })

  it('TC-MNT-02: keeps LaTeX as math rather than as dollar signs', () => {
    // This is the whole reason the summary moves into a note: `$$…$$` becomes a
    // blockMath node that KaTeX renders, instead of literal text.
    const result = appendSummaryToDocument(EMPTY, SUMMARY)
    const types = (result.content ?? []).map((node) => node.type)

    expect(types).toContain('blockMath')
    const math = (result.content ?? []).find((node) => node.type === 'blockMath')
    expect(String(math?.attrs?.latex)).toContain('\\lim_{h \\to 0}')
  })

  it('TC-MNT-03: does not stack a second copy when a meeting is reprocessed', () => {
    const once = appendSummaryToDocument(EMPTY, SUMMARY)
    const twice = appendSummaryToDocument(once, SUMMARY)

    expect(twice).toBe(once)
    const sections = noteDocumentToPlainText(twice).split('Key Concepts').length - 1
    expect(sections).toBe(1)
  })

  it('TC-MNT-04: still recognises the summary after the editor has reflowed it', () => {
    // A round-trip through the editor changes whitespace, not words. Matching on
    // markup would append a duplicate every time the note had been opened.
    const appended = appendSummaryToDocument(EMPTY, SUMMARY)
    const reflowed = normalizeNoteDocument(JSON.parse(JSON.stringify(appended)))

    expect(documentContainsSummary(reflowed, SUMMARY)).toBe(true)
    expect(appendSummaryToDocument(reflowed, SUMMARY)).toBe(reflowed)
  })

  it('TC-MNT-05: opens on the summary itself, with no wrapper heading', () => {
    // A note created for a meeting starts as a single empty paragraph, and an
    // "AI summary" banner above the content would make the note read
    // differently from the meetings tab it mirrors.
    const result = appendSummaryToDocument(EMPTY, SUMMARY)
    expect(result.content?.[0]?.type).toBe('heading')
    expect(result.content?.[0]?.content?.[0]?.text).toBe('Key Concepts')
  })

  it('TC-MNT-06: leaves the document alone when there is no summary to add', () => {
    const typed = docOf('my own notes')
    expect(appendSummaryToDocument(typed, '')).toBe(typed)
    expect(appendSummaryToDocument(typed, '   \n  ')).toBe(typed)
  })

  it('TC-MNT-07: appends a genuinely different summary rather than silently dropping it', () => {
    const first = appendSummaryToDocument(EMPTY, SUMMARY)
    const second = appendSummaryToDocument(first, '## Corrections\n\nThe exam moved to Friday.')

    expect(second).not.toBe(first)
    const text = noteDocumentToPlainText(second)
    expect(text).toContain('The derivative is defined as a limit.')
    expect(text).toContain('The exam moved to Friday.')
  })

  it('TC-MNT-08: carries the whole meeting, not just the summary', () => {
    // The meetings surface shows a transcript, recommendations and action items
    // too, and the summary row holds decisions and risks that were never
    // rendered anywhere at all. A note with only the summary is missing most of
    // what the meeting produced.
    const result = appendMeetingToDocument(EMPTY, {
      summaryMarkdown: SUMMARY,
      decisions: ['Move the exam to Friday'],
      risks: ['Lab equipment may not arrive'],
      recommendations: [{ text: 'Re-read chapter 3' }],
      actionItems: [{ task: 'Submit problem set', owner_name: 'Ethan', due_at: '2026-09-05T12:00:00Z' }],
    })
    const text = noteDocumentToPlainText(result)

    for (const expected of [
      'Decisions', 'Move the exam to Friday',
      'Risks', 'Lab equipment may not arrive',
      'Recommendations', 'Re-read chapter 3',
      'Action items', 'Submit problem set',
    ]) {
      expect(text).toContain(expected)
    }

    // Action items are things to do, so they get checkboxes.
    const taskList = (result.content ?? []).find((node) => node.type === 'taskList')
    expect(taskList?.content?.[0]?.type).toBe('taskItem')
    expect(taskList?.content?.[0]?.attrs?.checked).toBe(false)
  })

  it('TC-MNT-09: leaves the transcript out — it is the record, not the summary', () => {
    // 20k characters of raw speech would bury everything worth re-reading. The
    // transcript stays on the meetings surface, which has a tab for it.
    const result = appendMeetingToDocument(EMPTY, { summaryMarkdown: SUMMARY })
    expect(noteDocumentToPlainText(result)).not.toContain('Transcript')
  })

  it('TC-MNT-10: adding action items later does not append the meeting twice', () => {
    // Reprocessing regenerates artifacts. Keying the guard on the whole composed
    // body would report "not present" the moment one item changed.
    const first = appendMeetingToDocument(EMPTY, { summaryMarkdown: SUMMARY })
    const second = appendMeetingToDocument(first, {
      summaryMarkdown: SUMMARY,
      actionItems: [{ task: 'Something new' }],
    })
    expect(second).toBe(first)
  })

  it('TC-MNT-11: skips sections a meeting produced nothing for', () => {
    const result = appendMeetingToDocument(EMPTY, {
      summaryMarkdown: SUMMARY,
      decisions: [],
      risks: ['  ', ''],
      recommendations: [],
      actionItems: [],
    })
    const text = noteDocumentToPlainText(result)
    expect(text).not.toContain('Decisions')
    expect(text).not.toContain('Risks')
    expect(text).not.toContain('Recommendations')
  })
})

describe('buildMeetingNoteTitle', () => {
  it('TC-MNT-12: says what the meeting was about and when', () => {
    // A list of headlines with no dates cannot be read chronologically, which is
    // how course material is actually looked for.
    expect(buildMeetingNoteTitle({
      meetingTitle: 'Meeting 8/31/2026, 11:05:06 AM',
      headline: 'Static websites can appear dynamic through polling',
      startedAt: '2026-08-31T15:05:06Z',
    })).toBe('Static websites can appear dynamic through polling — 8/31/2026')
  })

  it('TC-MNT-13: refuses a headline that is really a piece of transcript', () => {
    // buildStructuredSummaryRegex falls back to lines[0].slice(0, 120) when the
    // model's JSON will not parse, which produces a sentence cut off mid-word.
    const transcriptFragment = "$5,900 at a rate of 7%. So when we're talking about annually, which of these formulas am I using? The first one. The fir"
    expect(buildMeetingNoteTitle({
      meetingTitle: 'Meeting 4/3/2026, 10:09:00 AM',
      headline: transcriptFragment,
      startedAt: '2026-04-03T14:09:00Z',
    })).toBe('Meeting — 4/3/2026')
  })

  it('TC-MNT-14: keeps a title the user chose themselves', () => {
    expect(buildMeetingNoteTitle({
      meetingTitle: 'CS 101 — Week 4',
      headline: 'Something the model wrote',
      startedAt: '2026-08-31T15:05:06Z',
    })).toBe('Something the model wrote — 8/31/2026')
    expect(buildMeetingNoteTitle({
      meetingTitle: 'CS 101 — Week 4',
      headline: null,
      startedAt: '2026-08-31T15:05:06Z',
    })).toBe('CS 101 — Week 4 — 8/31/2026')
  })

  it('TC-MNT-15: does not stamp a date onto a title that already has one', () => {
    const title = buildMeetingNoteTitle({
      headline: 'Review session for 8/31/2026',
      startedAt: '2026-08-31T15:05:06Z',
    })
    expect(title).toBe('Review session for 8/31/2026')
  })

  it('TC-MNT-16: falls back to the date, then to something rather than nothing', () => {
    expect(buildMeetingNoteTitle({ startedAt: '2026-08-31T15:05:06Z' })).toBe('Meeting — 8/31/2026')
    expect(buildMeetingNoteTitle({})).toBe('Meeting notes')
  })

  it('TC-MNT-17: a note opened at recording time is titled by date, then upgraded', () => {
    // The note now exists from the moment capture starts, so there is something
    // to type and draw into during the meeting. No summary exists yet, so the
    // date is all there is to name it by.
    const atStart = buildMeetingNoteTitle({
      meetingTitle: 'Meeting 9/2/2026, 10:00:00 AM',
      startedAt: '2026-09-02T14:00:00Z',
    })
    expect(atStart).toBe('Meeting — 9/2/2026')

    // Once the summary describes the meeting, the placeholder gives way. The
    // caller compares against exactly this value to know it is still a
    // placeholder and not a title the user typed.
    const afterSummary = buildMeetingNoteTitle({
      meetingTitle: 'Meeting 9/2/2026, 10:00:00 AM',
      headline: 'Polling, caching and client-side rendering',
      startedAt: '2026-09-02T14:00:00Z',
    })
    expect(afterSummary).toBe('Polling, caching and client-side rendering — 9/2/2026')
    expect(afterSummary).not.toBe(atStart)
  })
})
