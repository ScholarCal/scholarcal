/**
 * MTG-028: live insights (questions, key topics, insights) persisted with the
 * meeting, shown as "Lecture notes" in the meeting view and indexed with the
 * meeting summary for ask/search. Pure helpers plus two best-effort writers.
 */

export type LectureInsightKind = 'question' | 'insight' | 'topic' | 'answer'

export type LectureInsightRow = {
  meeting_id: string
  user_id: string
  kind: LectureInsightKind
  text: string
  normalized_key: string
  answer?: string | null
  answered_at?: string | null
  transcript_ms?: number | null
}

export type LectureNotes = {
  questions: Array<{ text: string; answer: string | null; transcript_ms: number | null }>
  topics: Array<{ text: string; transcript_ms: number | null }>
  insights: Array<{ text: string; transcript_ms: number | null }>
}

export type LiveInsights = { topics?: unknown; action_items?: unknown; questions?: unknown }

const MAX_TEXT = 2000
const MAX_KEY = 500

/**
 * Dedupe key. Conservative on purpose: only case, spacing, sentence
 * punctuation and K-map spellings are normalized, while word order and
 * mathematical symbols are kept, so "What is a K-map?" and "what is a k map"
 * collapse but "P(rain|clouds)" and "P(clouds|rain)", or "2+3" and "2-3", stay
 * distinct questions with their own answers.
 */
export function insightKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bk-?\s*maps?\b/g, 'karnaugh map')
    .replace(/[?!.,;:"“”‘’`]+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_KEY)
}

function cleanText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/^\s*(?:[-*]|\d+\.)\s*/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
}

function validMs(value: unknown): number | null {
  const ms = typeof value === 'number' ? Math.round(value) : NaN
  return Number.isFinite(ms) && ms >= 0 && ms <= 2_000_000_000 ? ms : null
}

/** Rows for one insights response; topics -> topic, action items -> insight, questions -> question. */
export function rowsFromInsights({
  meetingId,
  userId,
  insights,
  transcriptMs,
}: {
  meetingId: string
  userId: string
  insights: LiveInsights
  transcriptMs?: unknown
}): LectureInsightRow[] {
  const at = validMs(transcriptMs)
  const rows: LectureInsightRow[] = []
  const seen = new Set<string>()
  const add = (kind: LectureInsightKind, list: unknown) => {
    if (!Array.isArray(list)) return
    for (const item of list) {
      const text = cleanText(item)
      const key = insightKey(text)
      if (!text || !key || seen.has(`${kind}:${key}`)) continue
      seen.add(`${kind}:${key}`)
      rows.push({ meeting_id: meetingId, user_id: userId, kind, text, normalized_key: key, transcript_ms: at })
    }
  }
  add('question', insights.questions)
  add('topic', insights.topics)
  add('insight', insights.action_items)
  return rows
}

type StoredRow = Pick<LectureInsightRow, 'kind' | 'text' | 'answer' | 'transcript_ms'> & { created_at?: string | null }

const byTime = (a: StoredRow, b: StoredRow) =>
  (a.transcript_ms ?? Number.MAX_SAFE_INTEGER) - (b.transcript_ms ?? Number.MAX_SAFE_INTEGER)
  || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''))

/**
 * Display grouping across insight requests: the same key, or one wording that
 * only extends the other ("What is a Karnaugh map" / "What is a Karnaugh map
 * used for"). Word order matters, so reversed or re-ordered questions
 * ("does A cause B" / "does B cause A") stay separate.
 */
export function nearDuplicateKeys(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const left = a.split(' ')
  const right = b.split(' ')
  const [short, long] = left.length <= right.length ? [left, right] : [right, left]
  if (short.length < 3) return false
  return short.every((token, index) => long[index] === token)
}

/** Group stored rows for the meeting view, in transcript order, collapsing near-duplicates. */
export function groupLectureNotes(rows: StoredRow[]): LectureNotes {
  const sorted = [...rows].sort(byTime)
  const notes: LectureNotes = { questions: [], topics: [], insights: [] }
  const kept: Record<'question' | 'topic' | 'insight', string[]> = { question: [], topic: [], insight: [] }
  for (const row of sorted) {
    if (row.kind !== 'question' && row.kind !== 'topic' && row.kind !== 'insight') continue
    const key = insightKey(row.text)
    const dup = kept[row.kind].findIndex((existing) => nearDuplicateKeys(existing, key))
    const at = row.transcript_ms ?? null
    if (dup >= 0) {
      // Keep the first sighting; an answer given to a later wording still counts.
      if (row.kind === 'question' && !notes.questions[dup].answer && row.answer?.trim()) {
        notes.questions[dup].answer = row.answer.trim()
      }
      continue
    }
    kept[row.kind].push(key)
    if (row.kind === 'question') notes.questions.push({ text: row.text, answer: row.answer?.trim() || null, transcript_ms: at })
    else if (row.kind === 'topic') notes.topics.push({ text: row.text, transcript_ms: at })
    else notes.insights.push({ text: row.text, transcript_ms: at })
  }
  return notes
}

export function hasLectureNotes(notes: LectureNotes) {
  return notes.questions.length + notes.topics.length + notes.insights.length > 0
}

/** Plain-text block appended to the meeting summary knowledge document. */
export function renderLectureNotes(notes: LectureNotes): string {
  if (!hasLectureNotes(notes)) return ''
  const lines = ['Lecture notes (captured live)']
  if (notes.questions.length) {
    lines.push('Questions:')
    for (const question of notes.questions) {
      lines.push(`- ${question.text}`)
      if (question.answer) lines.push(`  Answer: ${question.answer.replace(/\s+/g, ' ').trim()}`)
    }
  }
  if (notes.topics.length) {
    lines.push('Key topics:')
    for (const topic of notes.topics) lines.push(`- ${topic.text}`)
  }
  if (notes.insights.length) {
    lines.push('Insights:')
    for (const insight of notes.insights) lines.push(`- ${insight.text}`)
  }
  return lines.join('\n')
}

/** Transcript time the latest segment started at, sent with insight requests. */
export function latestTranscriptMs(segments: ReadonlyArray<{ started_at_ms?: number | null }>): number | null {
  let latest: number | null = null
  for (const segment of segments) {
    const ms = segment.started_at_ms
    if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && (latest == null || ms > latest)) latest = ms
  }
  return latest
}

/** "12:34" for a transcript offset. */
export function formatTranscriptMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return ''
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

const CONFLICT = 'meeting_id,kind,normalized_key'

/**
 * Persist one insights response. Repeats are ignored (first sighting keeps its
 * transcript time). Best-effort: never throws, so live insights keep flowing.
 */
export async function persistLiveInsights(db: any, rows: LectureInsightRow[]): Promise<{ saved: number; error: string | null }> {
  if (!rows.length) return { saved: 0, error: null }
  try {
    const { error } = await db
      .from('meeting_live_insights')
      .upsert(rows, { onConflict: CONFLICT, ignoreDuplicates: true })
    return { saved: error ? 0 : rows.length, error: error?.message ?? null }
  } catch (error) {
    return { saved: 0, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Store the answer to a question (creating the question row if needed). Best-effort. */
export async function persistQuestionAnswer(
  db: any,
  { meetingId, userId, question, answer, transcriptMs, now = new Date() }:
  { meetingId: string; userId: string; question: string; answer: string; transcriptMs?: unknown; now?: Date },
): Promise<{ error: string | null }> {
  const text = cleanText(question)
  const key = insightKey(text)
  const cleanAnswer = typeof answer === 'string' ? answer.trim().slice(0, 20_000) : ''
  if (!text || !key || !cleanAnswer) return { error: null }
  try {
    const { data: existing, error: lookupError } = await db
      .from('meeting_live_insights')
      .select('id')
      .eq('meeting_id', meetingId)
      .eq('user_id', userId)
      .eq('kind', 'question')
      .eq('normalized_key', key)
      .maybeSingle()
    if (lookupError) return { error: lookupError.message }
    const stamp = now.toISOString()
    if (existing?.id) {
      const { error } = await db
        .from('meeting_live_insights')
        .update({ answer: cleanAnswer, answered_at: stamp, updated_at: stamp })
        .eq('id', existing.id)
        .eq('user_id', userId)
      return { error: error?.message ?? null }
    }
    const { error } = await db.from('meeting_live_insights').insert({
      meeting_id: meetingId,
      user_id: userId,
      kind: 'question',
      text,
      normalized_key: key,
      answer: cleanAnswer,
      answered_at: stamp,
      transcript_ms: validMs(transcriptMs),
    })
    return { error: error?.message ?? null }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** Load a meeting's notes (owner filter explicit, so service-role callers stay scoped). */
export async function loadLectureNotes(db: any, userId: string, meetingId: string): Promise<LectureNotes> {
  // Every row, paged past the API row cap in a stable order, before grouping:
  // a cut-off would hide later questions behind near-duplicate wordings.
  const rows: StoredRow[] = []
  for (let from = 0, pages = 0; pages < MAX_NOTE_PAGES; pages += 1) {
    const { data, error } = await db
      .from('meeting_live_insights')
      .select('kind,text,answer,transcript_ms,created_at')
      .eq('user_id', userId)
      .eq('meeting_id', meetingId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + NOTE_PAGE - 1)
    if (error) throw new Error(error.message)
    const page = (data ?? []) as StoredRow[]
    if (page.length === 0) break
    rows.push(...page)
    from += page.length
  }
  return groupLectureNotes(rows)
}

const NOTE_PAGE = 1000
/** Safety bound (50k rows); a live session writes a few rows a minute. */
const MAX_NOTE_PAGES = 50

/**
 * True when the error only says meeting_live_insights does not exist yet (the
 * migration is applied by hand after deploy). Readers treat that as "no
 * notes" so everything else keeps working; other errors still surface.
 */
export function isMissingLiveInsightsTable(message: string | null | undefined): boolean {
  if (!message || !/meeting_live_insights/.test(message)) return false
  return /does not exist|schema cache|could not find/i.test(message)
}
