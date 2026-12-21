import React from 'react'
import { formatTranscriptMs, hasLectureNotes, type LectureNotes } from '@/lib/meetings/lectureNotes'
import { LectureNotesDigester, type DigestList } from '@/lib/meetings/lectureNotesDigest'

/**
 * MTG-028: the questions, key topics and insights shown live while recording,
 * kept with the meeting (loaded by the meeting detail API).
 *
 * MTG-029: compact. Wordings of the same point are grouped, the most-discussed
 * few of each kind are shown, and the rest fold behind "Show N more" so a long
 * meeting no longer pushes everything else off the screen. Answers fold under
 * their question.
 */
const digester = new LectureNotesDigester()

function MoreFold<T>({ list, label, children }: { list: DigestList<T>; label: string; children: (items: T[]) => React.ReactNode }) {
  if (list.more.length === 0) return null
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs text-muted-foreground">Show {list.more.length} more {label}</summary>
      {children(list.more)}
    </details>
  )
}

export function LectureNotesSection({ notes, heading = 'Lecture notes' }: { notes?: LectureNotes | null; heading?: string }) {
  if (!notes || !hasLectureNotes(notes)) return null
  const digest = digester.digest(notes)
  const time = (ms: number | null) => {
    const label = formatTranscriptMs(ms)
    return label ? <span className="ml-1.5 text-[11px] tabular-nums text-muted-foreground/70">{label}</span> : null
  }

  const questionItems = (items: LectureNotes['questions']) => (
    <ul className="mt-0.5 space-y-0.5 text-sm">
      {items.map((question, index) => (
        <li key={`q-${index}`} className="leading-snug">
          {question.answer ? (
            <details>
              <summary className="cursor-pointer">{question.text}{time(question.transcript_ms)}</summary>
              <p className="mt-0.5 whitespace-pre-wrap pl-4 text-muted-foreground">{question.answer}</p>
            </details>
          ) : (
            <span>{question.text}{time(question.transcript_ms)}</span>
          )}
        </li>
      ))}
    </ul>
  )
  const topicItems = (items: LectureNotes['topics']) => (
    <ul className="mt-1 flex flex-wrap gap-1 text-xs">
      {items.map((topic, index) => (
        <li key={`t-${index}`} className="rounded-full border px-2 py-0.5">{topic.text}</li>
      ))}
    </ul>
  )
  const insightItems = (items: LectureNotes['insights']) => (
    <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-sm leading-snug text-muted-foreground">
      {items.map((insight, index) => (
        <li key={`i-${index}`}>{insight.text}{time(insight.transcript_ms)}</li>
      ))}
    </ul>
  )

  return (
    <section className="space-y-2" aria-label={heading}>
      <h4 className="font-medium">{heading}</h4>
      {digest.questions.shown.length > 0 && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Questions</p>
          {questionItems(digest.questions.shown)}
          <MoreFold list={digest.questions} label="questions">{questionItems}</MoreFold>
        </div>
      )}
      {digest.topics.shown.length > 0 && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Key topics</p>
          {topicItems(digest.topics.shown)}
          <MoreFold list={digest.topics} label="topics">{topicItems}</MoreFold>
        </div>
      )}
      {digest.insights.shown.length > 0 && (
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Insights</p>
          {insightItems(digest.insights.shown)}
          <MoreFold list={digest.insights} label="insights">{insightItems}</MoreFold>
        </div>
      )}
    </section>
  )
}
