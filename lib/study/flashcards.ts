/**
 * STD-001 / STD-002: flashcards derived from a note's own text.
 *
 * Nothing is copied out of the note: cards are recomputed on read, and only
 * the owner's review history (keyed by `cardKey`) is stored. Extraction is a
 * registry of strategies, so a new card shape is a new extractor rather than
 * an edit to the ones that exist. Everything here is pure.
 */

export type FlashcardKind = 'qa' | 'definition' | 'question' | 'heading' | 'formula'

export type Flashcard = {
  key: string
  noteId: string
  noteTitle: string
  courseName: string | null
  kind: FlashcardKind
  front: string
  back: string
}

export type FlashcardSourceNote = {
  id: string
  title: string | null
  course_name?: string | null
  content_markdown?: string | null
  plain_text?: string | null
  /** STD-008: what cards say they are from, when the title is a placeholder. */
  label?: string | null
  /**
   * STD-009: short cards an AI wrote from the meeting behind this note. When
   * present they replace the line rules, which rarely find a fact in a
   * conversational meeting note.
   */
  aiCards?: ReadonlyArray<{ kind: 'fact' | 'formula'; front: string; back: string }> | null
}

export const MAX_CARDS_PER_NOTE = 40
const MAX_FRONT = 240
/**
 * Flashcards are short (STD-001): a fact or a formula, at most a few
 * sentences. A longer answer is cut at a sentence boundary; one whose first
 * sentence is already too long is not a flashcard and is dropped.
 */
export const MAX_BACK = 280
export const MAX_BACK_SENTENCES = 3

type Draft = { kind: FlashcardKind; front: string; back: string }

/** A strategy that turns note lines into card drafts, marking the lines it used. */
export interface FlashcardExtractor {
  readonly kind: FlashcardKind
  extract(lines: string[], used: Set<number>): Draft[]
}

/** Inline markdown to readable text: emphasis, code ticks, links, list markers. */
export function cleanInline(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`
}

const ABBREVIATIONS = /(?:^|\s)(?:e\.g|i\.e|vs|approx|cf|al|fig|eq|no|dr|mr|mrs|ms|prof|st)\.$/i
// "etc." can end a sentence: it continues only when the next word is lowercase.
const TERMINAL_ABBREVIATION = /(?:^|\s)etc\.$/i

/**
 * Sentences: split after . ! or ? followed by whitespace, whatever the next
 * word starts with ("p-values", "Élan"), except after an abbreviation such as
 * "e.g." A decimal point has no space after it, so "r = 0.05" is never split.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = []
  for (const piece of text.split(/(?<=[.!?])\s+/)) {
    const part = piece.trim()
    if (!part) continue
    const last = out[out.length - 1]
    const continues = last !== undefined
      && (ABBREVIATIONS.test(last) || (TERMINAL_ABBREVIATION.test(last) && /^\p{Ll}/u.test(part)))
    if (continues) out[out.length - 1] += ` ${part}`
    else out.push(part)
  }
  return out
}

/** The answer cut to at most three sentences and MAX_BACK characters, or null when even one sentence is too long. */
export function shortAnswer(value: string): string | null {
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text) return null
  const sentences = splitSentences(text)
  let out = ''
  for (const sentence of sentences.slice(0, MAX_BACK_SENTENCES)) {
    const next = out ? `${out} ${sentence}` : sentence
    if (next.length > MAX_BACK) break
    out = next
  }
  return out || null
}

function words(value: string): number {
  return value.split(/\s+/).filter(Boolean).length
}

function isHeading(line: string): boolean {
  return /^#{1,6}\s+\S/.test(line)
}

function headingText(line: string): string {
  return cleanInline(line.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, ''))
}

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === ''
}

/** Lines after `start` up to a blank line, heading, or `stop` predicate (exclusive). */
function followingLines(lines: string[], start: number, stop: (line: string) => boolean, maxLines = 4): number[] {
  const out: number[] = []
  for (let i = start + 1; i < lines.length && out.length < maxLines; i += 1) {
    const line = lines[i]
    if (isBlank(line)) {
      if (out.length === 0) continue
      break
    }
    if (isHeading(line) || stop(line)) break
    out.push(i)
  }
  return out
}

const QUESTION_PREFIX = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:q|question)(?:\*\*)?\s*[:.)]\s*(?:\*\*)?\s*/i
const ANSWER_PREFIX = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:a|answer)(?:\*\*)?\s*[:.)]\s*(?:\*\*)?\s*/i

/** `Q: …` / `A: …` pairs; the answer may continue on following lines. */
export const qaPairExtractor: FlashcardExtractor = {
  kind: 'qa',
  extract(lines, used) {
    const drafts: Draft[] = []
    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i) || !QUESTION_PREFIX.test(lines[i])) continue
      const front = cleanInline(lines[i].replace(QUESTION_PREFIX, ''))
      const next = followingLines(lines, i, (line) => QUESTION_PREFIX.test(line), 1)[0]
      if (!front || next === undefined || !ANSWER_PREFIX.test(lines[next])) continue
      const rest = followingLines(lines, next, (line) => QUESTION_PREFIX.test(line) || ANSWER_PREFIX.test(line), 3)
      const back = [lines[next].replace(ANSWER_PREFIX, ''), ...rest.map((index) => lines[index])]
        .map(cleanInline).filter(Boolean).join(' ')
      if (!back) continue
      for (const index of [i, next, ...rest]) used.add(index)
      drafts.push({ kind: 'qa', front, back })
    }
    return drafts
  },
}

// `=` between two short sides, not inside a URL or prose like "x = the thing we discussed".
const LABELED_FORMULA = /^(?<label>[A-Za-z][^=:]{0,60}?)\s*(?::|—|–|\s-\s)\s*(?<eq>[^=]{1,60}=[^=].*)$/
const BARE_FORMULA = /^(?<lhs>[^=:]{1,30}?)\s*=\s*(?<rhs>[^=].*)$/
const MAX_FORMULA = 120

function looksLikeMath(value: string, lhs?: string): boolean {
  // Symbols, digits, single-letter variables or operators: "a^2 + b^2 = c^2".
  if (/[\d^*/+\-−×÷√∑∫π()²³]|\b[a-zA-Z]\b/.test(value) && words(value) <= 14) return true
  // A compact product of variables after a one-to-three letter symbol: "F = ma", "V = IR".
  // Metadata ("TA = Alex") and names are not products; one-letter symbols ("A = lw")
  // and two-letter products ("E = Pt") are.
  const symbol = lhs?.trim() ?? ''
  const rhs = value.trim()
  if (!symbol || (symbol.length > 1 && NOT_A_TERM.has(symbol.toLowerCase())) || (rhs.length > 2 && /^[A-Z][a-z]+$/.test(rhs))) return false
  return /^[A-Za-z]{1,3}$/.test(symbol) && /^[A-Za-z]{1,4}$/.test(rhs)
}

/** Formula lines: `Name: A = P(1 + r)^t`, or a bare `F = ma` (asked as `F = ?`, with its section heading). */
export const formulaExtractor: FlashcardExtractor = {
  kind: 'formula',
  extract(lines, used) {
    const drafts: Draft[] = []
    let heading: string | null = null
    lines.forEach((raw, index) => {
      if (isHeading(raw)) { heading = headingText(raw); return }
      if (used.has(index) || /https?:\/\//i.test(raw) || !raw.includes('=')) return
      const line = cleanInline(raw)
      if (line.length > MAX_FORMULA) return
      const labeled = line.match(LABELED_FORMULA)
      if (labeled?.groups && looksLikeMath(labeled.groups.eq) && words(labeled.groups.label) <= 6) {
        used.add(index)
        drafts.push({ kind: 'formula', front: labeled.groups.label.trim(), back: labeled.groups.eq.trim() })
        return
      }
      const bare = line.match(BARE_FORMULA)
      if (!bare?.groups || words(bare.groups.lhs) > 4 || !looksLikeMath(bare.groups.rhs, bare.groups.lhs)) return
      const context = heading && !GENERIC_HEADINGS.has(heading.toLowerCase().replace(/[:.]+$/, '')) ? `${heading}: ` : ''
      used.add(index)
      drafts.push({ kind: 'formula', front: `${context}${bare.groups.lhs.trim()} = ?`, back: line })
    })
    return drafts
  },
}

// Labels that read like definitions but are metadata in meeting/lecture notes.
const NOT_A_TERM = new Set([
  'date', 'time', 'when', 'where', 'location', 'room', 'attendees', 'participants', 'speaker', 'speakers',
  'owner', 'status', 'due', 'due date', 'link', 'links', 'url', 'email', 'phone', 'note', 'notes', 'todo',
  'to do', 'tags', 'course', 'class', 'professor', 'instructor', 'ta', 'source', 'summary', 'agenda',
  'action items', 'next steps', 'q', 'a', 'question', 'answer', 'step', 'example', 'eg', 'e.g', 'ie', 'i.e',
])

const DEFINITION_PATTERNS: RegExp[] = [
  /^(?<term>[^:]{1,80}?)\s*::\s*(?<def>.+)$/,
  /^\*\*(?<term>[^*]{1,80}?)\*\*\s*[:—–-]\s*(?<def>.+)$/,
  /^\*\*(?<term>[^*]{1,80}?):\*\*\s*(?<def>.+)$/,
  /^(?<term>[A-Z0-9(][^:]{0,59}?)\s+[—–-]\s+(?<def>.+)$/,
  /^(?<term>[A-Z0-9(][^:]{0,59}?):\s+(?<def>.+)$/,
]

/** `term :: definition`, `**term**: definition`, `Term: definition`, `Term — definition`. */
export const definitionExtractor: FlashcardExtractor = {
  kind: 'definition',
  extract(lines, used) {
    const drafts: Draft[] = []
    lines.forEach((raw, index) => {
      if (used.has(index) || isHeading(raw) || /https?:\/\//i.test(raw)) return
      const line = raw.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, '').trim()
      for (const pattern of DEFINITION_PATTERNS) {
        const match = line.match(pattern)
        if (!match?.groups) continue
        const term = cleanInline(match.groups.term)
        const def = cleanInline(match.groups.def)
        const loose = pattern === DEFINITION_PATTERNS[3] || pattern === DEFINITION_PATTERNS[4]
        if (!term || !def || term.endsWith('?')) break
        if (NOT_A_TERM.has(term.toLowerCase().replace(/[.:]+$/, ''))) break
        if (words(term) > (loose ? 5 : 8) || words(def) < 2) break
        if (/^\d+([.:]\d+)*$/.test(term)) break
        used.add(index)
        drafts.push({ kind: 'definition', front: term, back: def })
        break
      }
    })
    return drafts
  },
}

/** A line that asks a question, answered by the line(s) right after it. */
export const questionLineExtractor: FlashcardExtractor = {
  kind: 'question',
  extract(lines, used) {
    const drafts: Draft[] = []
    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i) || isHeading(lines[i])) continue
      const front = cleanInline(lines[i])
      if (!front.endsWith('?') || words(front) < 3) continue
      // Never skip over an answer another card already took: the next line
      // would then answer the question wrongly. Keep only the untaken lines
      // right after the question; none means another card covers it.
      const following = followingLines(lines, i, (line) => cleanInline(line).endsWith('?'), 2)
      const firstTaken = following.findIndex((index) => used.has(index))
      const answer = firstTaken === -1 ? following : following.slice(0, firstTaken)
      if (answer.length === 0) continue
      const back = answer.map((index) => cleanInline(lines[index])).filter(Boolean).join(' ')
      if (!back) continue
      for (const index of [i, ...answer]) used.add(index)
      drafts.push({ kind: 'question', front, back })
    }
    return drafts
  },
}

// Section names generated by meeting summaries and templates: not study prompts.
const GENERIC_HEADINGS = new Set([
  'summary', 'overview', 'notes', 'key points', 'key takeaways', 'takeaways', 'action items', 'next steps',
  'decisions', 'transcript', 'questions', 'open questions', 'agenda', 'attendees', 'participants', 'topics',
  'insights', 'lecture notes', 'todo', 'to do', 'tasks', 'follow ups', 'follow-ups', 'highlights', 'misc',
  'introduction', 'intro', 'conclusion', 'references', 'resources', 'links', 'homework',
])

/** A non-generic heading, with the start of its section as the answer. */
export const headingSectionExtractor: FlashcardExtractor = {
  kind: 'heading',
  extract(lines, used) {
    const drafts: Draft[] = []
    for (let i = 0; i < lines.length; i += 1) {
      if (!isHeading(lines[i])) continue
      const front = headingText(lines[i])
      if (!front || GENERIC_HEADINGS.has(front.toLowerCase().replace(/[:.]+$/, ''))) continue
      const body: string[] = []
      for (let j = i + 1; j < lines.length && !isHeading(lines[j]); j += 1) {
        // Lines another card already asks about (a formula, a definition) are not repeated here.
        if (used.has(j)) continue
        const text = cleanInline(lines[j])
        if (text) body.push(text)
        if (body.join(' ').length >= MAX_BACK * 2) break
      }
      const back = body.join(' ')
      if (words(back) < 3) continue
      drafts.push({ kind: 'heading', front, back })
    }
    return drafts
  },
}

/** Extractors in priority order (STD-001). */
export const FLASHCARD_EXTRACTORS: readonly FlashcardExtractor[] = [
  qaPairExtractor,
  formulaExtractor,
  definitionExtractor,
  questionLineExtractor,
  headingSectionExtractor,
]

export function normalizeFront(front: string): string {
  return front.toLowerCase().replace(/[?!.,;:"'“”‘’`*_]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** FNV-1a 32-bit, base36. Stable across runtimes; collisions only matter within one note. */
function hash(value: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

export function cardKey(noteId: string, front: string): string {
  return `n:${noteId}:${hash(normalizeFront(front))}`
}

/** Note text as lines: the markdown when present (it keeps headings), else plain text. */
function noteLines(note: FlashcardSourceNote): string[] {
  const text = (note.content_markdown && note.content_markdown.trim()) || note.plain_text || ''
  return text.replace(/\r\n?/g, '\n').split('\n')
}

export function deriveNoteFlashcards(
  note: FlashcardSourceNote,
  extractors: readonly FlashcardExtractor[] = FLASHCARD_EXTRACTORS,
): Flashcard[] {
  const title = (note.label ?? '').trim() || (note.title ?? '').trim() || 'Untitled note'
  const lines = noteLines(note)
  const used = new Set<number>()
  const seen = new Set<string>()
  const cards: Flashcard[] = []
  const push = (draft: Draft) => {
    const front = clip(draft.front, MAX_FRONT)
    // A formula is kept whole ("n! / (a! b!)" has no sentences); prose is cut to three sentences.
    const formula = draft.kind === 'formula' ? draft.back.replace(/\s+/g, ' ').trim() : ''
    const back = draft.kind === 'formula' ? (formula && formula.length <= MAX_BACK ? formula : null) : shortAnswer(draft.back)
    const normalized = normalizeFront(front)
    if (!normalized || !back || seen.has(normalized) || cards.length >= MAX_CARDS_PER_NOTE) return
    seen.add(normalized)
    cards.push({
      key: cardKey(note.id, front),
      noteId: note.id,
      noteTitle: title,
      courseName: note.course_name ?? null,
      kind: draft.kind,
      front,
      back,
    })
  }

  if (note.aiCards && note.aiCards.length > 0) {
    for (const card of note.aiCards) push({ kind: card.kind === 'formula' ? 'formula' : 'qa', front: card.front, back: card.back })
    return cards
  }
  for (const extractor of extractors) extractor.extract(lines, used).forEach(push)

  return cards
}

/** STD-002 search: every query word must appear; front matches outrank back, then title. */
export function searchFlashcards(cards: Flashcard[], query: string): Flashcard[] {
  const terms = query.toLowerCase().split(/\s+/).map((term) => term.trim()).filter(Boolean)
  if (terms.length === 0) return cards
  const scored = cards.map((card, index) => {
    const front = card.front.toLowerCase()
    const back = card.back.toLowerCase()
    const title = `${card.noteTitle} ${card.courseName ?? ''}`.toLowerCase()
    let score = 0
    for (const term of terms) {
      const hit = (front.includes(term) ? 6 : 0) + (back.includes(term) ? 2 : 0) + (title.includes(term) ? 1 : 0)
      if (hit === 0) return { card, index, score: -1 }
      score += hit
    }
    return { card, index, score }
  })
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.card)
}

/** What a reminder asks, so a nudge is a question and not just "go study". */
export function promptForCard(card: Pick<Flashcard, 'kind' | 'front'>): string {
  switch (card.kind) {
    case 'definition':
      return `Define: ${card.front}`
    case 'heading':
      return `Explain: ${card.front}`
    case 'formula':
      return card.front.endsWith('?') ? card.front : `Formula: ${card.front}`
    default:
      return card.front
  }
}
