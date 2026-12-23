import { callOpenAI } from '@/lib/meetings/openai'
import { parseModelJson } from '@/lib/meetings/modelJson'
import type { EmbeddingProvider } from './embeddings'
import { normalizeParticipants, participantLabel, type MeetingParticipant } from './people'
import { QUESTION_FILLER, analyzeQuery, containsWord } from './queryAnalysis'
import { searchKnowledge, type KnowledgeHit } from './search'
import { renderActionItem, type Db } from './sources'

/**
 * Conversational answers over the owner's meetings (API-014).
 *
 *   question → parse (rules; a cheap JSON model call only when the rules find
 *   no person and the question is long) → candidate meetings (participants /
 *   title / people-metadata match + knowledge search) → group hits by meeting
 *   → load each meeting's summary, decisions, action items and best
 *   transcript excerpts → keep the top 5, labelled M1..M5 (newest first) with date and title
 *   → one model call that answers only from that evidence with [M#]
 *   citations → citations validated here; a meeting list if anything fails.
 *
 * Every read is filtered by the explicit owner id: this runs on the
 * service-role client (the search RPCs are service-role only).
 */

export type LlmComplete = (systemPrompt: string, userContent: string, options?: { signal?: AbortSignal }) => Promise<string | null>

export type AskInput = {
  question: string
  since?: string | null
  until?: string | null
}

export type AskMeeting = {
  ref: string
  /** null for a note someone shared with the owner (ORG-007); see note_id. */
  meeting_id: string | null
  /** ORG-007: set when this source is a note another user shared with the owner. */
  note_id?: string
  author?: string
  title: string
  started_at: string | null
  participants: MeetingParticipant[]
  app_link: string
  cited: boolean
}

export type AskClarify = { question: string; options: Array<{ ref: string; meeting_id: string | null; label: string }> }

export type AskResponse = {
  reply: string
  meetings: AskMeeting[]
  clarify?: AskClarify
  index_pending: boolean
}

/** answered = the model's reply passed validation; the caller refunds quota otherwise. */
export type AskOutcome = { status: 'answered' | 'fallback' | 'no_match'; response: AskResponse }

export const MAX_ASK_MEETINGS = 5
/** ORG-007: notes other people shared with the owner, added after the meetings. */
export const MAX_ASK_SHARED_NOTES = 2
/** ~12k tokens of evidence at ~4 characters per token. */
export const EVIDENCE_CHAR_BUDGET = 48_000
/**
 * Time for the model calls of one ask (parse + answer). The routes run for at
 * most 60 s, so a stalled provider must give control back early enough to
 * return the meeting list and refund the reserved AI call.
 */
export const DEFAULT_ASK_DEADLINE_MS = 40_000
const MEETING_LIST_LIMIT = 500
const SEARCH_LIMIT = 30

// ---------------------------------------------------------------------------
// 1. Question parsing

export type ParsedQuestion = {
  people: string[]
  topics: string[]
  since: string | null
  until: string | null
  usedModel: boolean
}

const NAME_VERBS = 'say|said|tell|told|suggest|suggested|recommend|recommended|mention|mentioned|think|want|ask|advise|advised|propose|proposed'
const LOWERCASE_PERSON_PATTERNS = [
  new RegExp(`\\b(?:did|does|do|has|had)\\s+([a-z][a-z'’-]{2,})\\s+(?:${NAME_VERBS})\\b`, 'gi'),
  /\b(?:meeting|call|chat|session|talk|1:1|one-on-one)\s+with\s+([a-z][a-z'’-]{2,}(?:\s+[a-z][a-z'’-]{2,})?)/gi,
]

/** Generic intent words: they describe the question, not what to look for. */
const INTENT_WORDS = new Set([
  'suggest', 'suggested', 'suggestion', 'suggestions', 'recommend', 'recommended', 'recommendation', 'recommendations',
  'advice', 'advise', 'advised', 'should', 'do', 'next', 'steps', 'step', 'plan', 'idea', 'ideas',
])

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_MS = 86_400_000

function utcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
}

/** A day window widened by a day each side, so a local-time date never misses its UTC instant. */
function dayWindow(day: Date): { since: string; until: string } {
  return { since: new Date(day.getTime() - DAY_MS).toISOString(), until: new Date(day.getTime() + 2 * DAY_MS).toISOString() }
}

/** Explicit dates only ("yesterday", "last week", "Nov 16", "11/16"); anything vaguer is left to search. */
export function parseDateHint(question: string, now: Date): { since: string; until: string } | null {
  const text = question.toLowerCase()
  const today = utcDay(now)
  if (/\byesterday\b/.test(text)) return dayWindow(new Date(today.getTime() - DAY_MS))
  if (/\btoday\b/.test(text)) return dayWindow(today)
  if (/\blast week\b/.test(text)) return { since: new Date(today.getTime() - 14 * DAY_MS).toISOString(), until: new Date(today.getTime() + DAY_MS).toISOString() }
  if (/\bthis week\b/.test(text)) return { since: new Date(today.getTime() - 7 * DAY_MS).toISOString(), until: new Date(today.getTime() + 2 * DAY_MS).toISOString() }
  if (/\blast month\b/.test(text)) return { since: new Date(today.getTime() - 62 * DAY_MS).toISOString(), until: new Date(today.getTime() + DAY_MS).toISOString() }
  const named = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+((?:19|20)\d{2})\b)?/)
  const numeric = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/)
  let month: number | null = null
  let day: number | null = null
  let year: number | null = null
  if (named) {
    month = MONTHS.indexOf(named[1])
    day = Number(named[2])
    if (named[3]) year = Number(named[3])
  } else if (numeric) {
    month = Number(numeric[1]) - 1
    day = Number(numeric[2])
    if (numeric[3]) year = Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3])
  }
  if (month === null || day === null || month < 0 || month > 11 || day < 1 || day > 31) return null
  let date = new Date(Date.UTC(year ?? today.getUTCFullYear(), month, day))
  // "Nov 16" asked in January means last November.
  if (year === null && date.getTime() > today.getTime() + DAY_MS) date = new Date(Date.UTC(today.getUTCFullYear() - 1, month, day))
  return dayWindow(date)
}

/** Rules first: capitalised runs ("Isaac Golden") and "did X say" / "meeting with X" patterns. */
export function parseQuestionRules(question: string, now = new Date()): ParsedQuestion {
  const analysis = analyzeQuery(question)
  const tokens = question.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []
  const nouns = new Set(analysis.properNouns)
  const people: string[] = []
  let run: string[] = []
  const flush = () => {
    if (run.length) people.push(run.join(' '))
    run = []
  }
  for (const token of tokens) {
    const word = token.replace(/['’]s$/i, '')
    if (nouns.has(word)) run.push(word)
    else flush()
  }
  flush()
  for (const pattern of LOWERCASE_PERSON_PATTERNS) {
    for (const match of question.matchAll(pattern)) {
      const name = match[1].split(/\s+/).filter((word) => !QUESTION_FILLER.has(word.toLowerCase())).join(' ')
      if (name && !people.some((person) => containsWord(person, name))) people.push(name)
    }
  }
  const personWords = new Set(people.flatMap((person) => person.toLowerCase().split(/\s+/)))
  const topics = analysis.keywords.filter((word) => !personWords.has(word) && !INTENT_WORDS.has(word) && !QUESTION_FILLER.has(word))
  const dates = parseDateHint(question, now)
  return { people, topics, since: dates?.since ?? null, until: dates?.until ?? null, usedModel: false }
}

/** The model is consulted only when the rules found nobody in a question long enough to hide a name. */
export function questionNeedsModelParse(parsed: ParsedQuestion): boolean {
  return parsed.people.length === 0 && parsed.topics.length >= 3
}

export const PARSE_SYSTEM_PROMPT = [
  'Extract search hints from a question someone asks about their own recorded meetings.',
  'Return JSON only: {"people": string[], "topics": string[]}.',
  'people: names of other people the question refers to, exactly as written (may be lowercase). No pronouns.',
  'topics: up to 5 short content keywords. No filler words.',
].join('\n')

export async function parseQuestion(question: string, complete: LlmComplete | null, now = new Date()): Promise<ParsedQuestion> {
  const parsed = parseQuestionRules(question, now)
  if (!complete || !questionNeedsModelParse(parsed)) return parsed
  try {
    const json = parseModelJson(await complete(PARSE_SYSTEM_PROMPT, question.slice(0, 1_000)))
    const strings = (value: unknown) => (Array.isArray(value) ? value : [])
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item && item.length <= 80)
    const people = strings(json?.people).filter((name) => !QUESTION_FILLER.has(name.toLowerCase())).slice(0, 5)
    const topics = strings(json?.topics).map((topic) => topic.toLowerCase()).slice(0, 5)
    return {
      ...parsed,
      people: people.length ? people : parsed.people,
      topics: topics.length ? [...new Set([...topics, ...parsed.topics])] : parsed.topics,
      usedModel: true,
    }
  } catch {
    return parsed
  }
}

// ---------------------------------------------------------------------------
// 2. Candidate meetings

type SessionRow = { id: string; title: string | null; started_at: string | null; participants: unknown; deleted_at?: string | null }

export type MeetingCandidate = {
  meetingId: string
  score: number
  direct: number
  hits: KnowledgeHit[]
}

/** Strength of a direct match: a participant beats people metadata beats the title. */
export const DIRECT_MATCH = { participant: 1, people: 0.8, title: 0.6 } as const

function nameMatches(haystack: string, person: string): boolean {
  const words = person.split(/\s+/).filter(Boolean)
  return words.length > 0 && words.every((word) => containsWord(haystack, word))
}

export function directMatchScore(
  people: string[],
  meeting: { title: string | null; participants: MeetingParticipant[]; peopleMetadata: string[] },
): number {
  let best = 0
  // Each participant (name + email local part) and each people entry is
  // checked on its own, so "Isaac Golden" never matches Isaac Newton plus
  // Alice Golden.
  const participants = meeting.participants
    .map((participant) => `${participant.name ?? ''} ${(participant.email ?? '').split('@')[0].replace(/[._-]+/g, ' ')}`)
  const matchesOne = (identities: string[], person: string) => identities.some((identity) => nameMatches(identity, person))
  for (const person of people) {
    if (matchesOne(participants, person)) best = Math.max(best, DIRECT_MATCH.participant)
    else if (matchesOne(meeting.peopleMetadata, person)) best = Math.max(best, DIRECT_MATCH.people)
    else if (nameMatches(meeting.title ?? '', person)) best = Math.max(best, DIRECT_MATCH.title)
  }
  return best
}

export function meetingIdOfHit(hit: Pick<KnowledgeHit, 'source_type' | 'source_id' | 'metadata'>): string | null {
  if (hit.source_type === 'meeting_summary' || hit.source_type === 'meeting_transcript') return hit.source_id
  return typeof hit.metadata?.meeting_id === 'string' ? hit.metadata.meeting_id : null
}

/** Search hits → one entry per meeting, best hit first. */
export function groupHitsByMeeting(hits: KnowledgeHit[]): Map<string, KnowledgeHit[]> {
  const groups = new Map<string, KnowledgeHit[]>()
  for (const hit of hits) {
    const meetingId = meetingIdOfHit(hit)
    if (!meetingId) continue
    groups.set(meetingId, [...(groups.get(meetingId) ?? []), hit])
  }
  for (const list of groups.values()) list.sort((a, b) => b.score - a.score)
  return groups
}

/**
 * Rank meetings: direct people/title match plus the best search score (and a
 * little for more supporting hits). When the question names someone and some
 * meetings record that person, only those — or ones whose hits name the person
 * in capitalised prose — stay in the running.
 */
export function rankMeetingCandidates(
  people: string[],
  direct: Map<string, number>,
  grouped: Map<string, KnowledgeHit[]>,
): MeetingCandidate[] {
  const ids = new Set([...direct.keys(), ...grouped.keys()])
  let candidates: MeetingCandidate[] = [...ids].map((meetingId) => {
    const hits = grouped.get(meetingId) ?? []
    const best = hits[0]?.score ?? 0
    const support = Math.min(hits.length - 1, 3) * 0.05
    const directScore = direct.get(meetingId) ?? 0
    return { meetingId, direct: directScore, hits, score: directScore + best + Math.max(support, 0) }
  })
  if (people.length && candidates.some((candidate) => candidate.direct > 0)) {
    const mentions = (candidate: MeetingCandidate) => candidate.hits.some((hit) =>
      people.some((person) => person.split(/\s+/).every((word) => containsWord(hit.snippet, word[0].toUpperCase() + word.slice(1), true))))
    candidates = candidates.filter((candidate) => candidate.direct > 0 || mentions(candidate))
  }
  return candidates
    .filter((candidate) => candidate.direct > 0 || candidate.hits.length > 0)
    .sort((a, b) => b.score - a.score)
}

// ---------------------------------------------------------------------------
// 3. Evidence and labels

export type MeetingEvidence = {
  ref: string
  meetingId: string
  title: string
  startedAt: string | null
  dateLabel: string
  participants: MeetingParticipant[]
  people: string[]
  headline: string | null
  summary: string | null
  decisions: string[]
  /** Risks from the meeting summary (indexed alongside the summary prose). */
  risks?: string[]
  actionItems: string[]
  /** Matched passages from the note linked to this meeting (owner writing and/or appended artifacts). */
  notes?: string[]
  excerpts: string[]
  appLink: string
  /** ORG-007: this evidence is a note another user shared with the owner. */
  noteId?: string
  author?: string
}

export function formatMeetingDate(iso: string | null, timeZone = 'UTC'): string {
  if (!iso) return 'Undated'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Undated'
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(date)
  }
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => (typeof item === 'string' ? item : item && typeof item === 'object'
      ? String((item as Record<string, unknown>).text ?? (item as Record<string, unknown>).title ?? '')
      : ''))
    .map((item) => item.trim())
    .filter(Boolean)
}

function chunkBody(content: string): string {
  const at = content.indexOf('\n\n')
  return (at < 0 ? content : content.slice(at + 2)).trim()
}

/** Transcript chunks most about the question first: person and topic words, then search rank. */
export function pickExcerpts(
  chunks: Array<{ chunk_index: number; content: string }>,
  terms: string[],
  rankedIndexes: number[],
  max = 2,
): string[] {
  const score = (content: string) => terms.reduce((sum, term) => sum + (containsWord(content, term) ? 1 : 0), 0)
  return [...chunks]
    .map((chunk) => ({ chunk, body: chunkBody(chunk.content) }))
    .sort((a, b) => score(b.body) - score(a.body)
      || (rankedIndexes.indexOf(a.chunk.chunk_index) === -1 ? 99 : rankedIndexes.indexOf(a.chunk.chunk_index))
        - (rankedIndexes.indexOf(b.chunk.chunk_index) === -1 ? 99 : rankedIndexes.indexOf(b.chunk.chunk_index))
      || a.chunk.chunk_index - b.chunk.chunk_index)
    .slice(0, max)
    .sort((a, b) => a.chunk.chunk_index - b.chunk.chunk_index)
    .map((entry) => entry.body)
}

/** One meeting's evidence block, within its share of the budget. */
export function renderEvidence(meeting: MeetingEvidence, budget: number): string {
  if (meeting.noteId) {
    const head = `### [${meeting.ref}] ${meeting.dateLabel} — Note "${meeting.title}" written by ${meeting.author ?? 'another ScholarCal user'} and shared with the owner`
    const each = Math.max(200, Math.floor((budget - head.length) / Math.max(meeting.notes?.length ?? 1, 1)) - 10)
    return truncate([head, ...(meeting.notes ?? []).map((note) => `"""\n${truncate(note, each)}\n"""`)].join('\n'), budget)
  }
  const lines = [`### [${meeting.ref}] ${meeting.dateLabel} — ${meeting.title}`]
  if (meeting.participants.length) lines.push(`Participants: ${meeting.participants.map(participantLabel).join(', ')}`)
  if (meeting.people.length) lines.push(`People named in this meeting's notes: ${meeting.people.join(', ')}`)
  if (meeting.headline) lines.push(`Summary headline: ${meeting.headline}`)
  if (meeting.summary) lines.push(`Summary:\n${truncate(meeting.summary, Math.floor(budget * 0.4))}`)
  if (meeting.decisions.length) lines.push(`Decisions:\n${meeting.decisions.map((item) => `- ${item}`).join('\n')}`)
  if (meeting.risks?.length) lines.push(`Risks:\n${meeting.risks.map((item) => `- ${item}`).join('\n')}`)
  if (meeting.actionItems.length) lines.push(`Action items:\n${meeting.actionItems.map((item) => `- ${item}`).join('\n')}`)
  if (meeting.notes?.length) {
    const each = Math.max(200, Math.floor((budget * 0.25) / meeting.notes.length))
    lines.push(`Notes linked to this meeting (may hold the owner's writing and automatically appended meeting artifacts; authorship and timing are not established, so do not present them as the owner's words or as said in the meeting):\n${meeting.notes.map((note) => `"""\n${truncate(note, each)}\n"""`).join('\n')}`)
  }
  const head = lines.join('\n')
  const room = budget - head.length - 40
  if (meeting.excerpts.length && room > 200) {
    const each = Math.floor(room / meeting.excerpts.length)
    lines.push(`Transcript excerpts (speaker labels are generic):\n${meeting.excerpts.map((excerpt) => `"""\n${truncate(excerpt, each - 10)}\n"""`).join('\n')}`)
  }
  return truncate(lines.join('\n'), budget)
}

export const ANSWER_SYSTEM_PROMPT = [
  'You answer the owner\'s question about their own recorded meetings, using ONLY the evidence provided.',
  'Rules:',
  '1. Use only facts stated in the evidence. If it does not answer the question, say so briefly. Never invent advice, names or dates.',
  '2. Cite every claim with the label of the meeting it comes from in square brackets, e.g. [M1]. Only use labels that appear in the evidence.',
  '3. When more than one meeting is relevant, answer for each meeting separately, in date order, opening each part with its date, e.g. "On Nov 16 [M1] … On Oct 20 [M2] …". Never merge advice from different meetings into one list.',
  '4. Transcript speaker labels are generic (Speaker 1, Speaker 2). Do not attribute a statement or quote to a named person unless the evidence text itself does (the summary says "Isaac Golden recommended…", or the speaker introduces themself). Otherwise phrase it as "in your meeting with Golden, …" or "the advice in that meeting was…".',
  '5. If the question could refer to different meetings that are about different things and you cannot tell which one the owner means, set "clarify" with one short question and the candidate labels, and keep the reply to a one-line summary of each candidate.',
  '6. Speak to the owner as "you". Be conversational and concise: a few sentences or a short list per meeting.',
  'Return JSON only, no prose around it:',
  '{"reply": string, "citations": string[], "clarify": null | {"question": string, "options": string[]}}',
].join('\n')

export function buildAnswerPrompt(question: string, meetings: MeetingEvidence[], today: string): { system: string; user: string } {
  const budget = Math.floor(EVIDENCE_CHAR_BUDGET / Math.max(meetings.length, 1))
  const evidence = meetings.map((meeting) => renderEvidence(meeting, budget)).join('\n\n')
  const index = meetings.map((meeting) => `[${meeting.ref}] ${meeting.dateLabel} — ${meeting.title}`).join('\n')
  return {
    system: ANSWER_SYSTEM_PROMPT,
    user: `Today is ${today}.\nQuestion: ${question}\n\nCandidate meetings:\n${index}\n\nEvidence:\n${evidence}${meetings.some((meeting) => meeting.noteId)
      ? '\n\nSome evidence blocks are notes another ScholarCal user wrote and shared with the owner. Cite them by label like the meetings, and say whose note it is (e.g. "Fran\'s note [M3] says…").'
      : ''}`,
  }
}

// ---------------------------------------------------------------------------
// 4. Validation

const CITATION = /\[\s*(M\d+(?:\s*[,;]\s*M\d+)*)\s*\]/gi

/** Drop citations to labels we did not provide; returns the cleaned reply and the labels it cites. */
export function validateCitations(reply: string, refs: string[]): { reply: string; cited: string[] } {
  const known = new Set(refs.map((ref) => ref.toUpperCase()))
  const cited = new Set<string>()
  const cleaned = reply.replace(CITATION, (_match, group: string) => {
    const valid = group.split(/[,;]/).map((ref) => ref.trim().toUpperCase()).filter((ref) => known.has(ref))
    valid.forEach((ref) => cited.add(ref))
    return valid.length ? `[${valid.join(', ')}]` : ''
  })
  return {
    reply: cleaned.replace(/[ \t]{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim(),
    cited: refs.filter((ref) => cited.has(ref.toUpperCase())),
  }
}

export type ValidatedAnswer = { reply: string; cited: string[]; clarify: { question: string; options: string[] } | null }

export function validateAnswer(raw: string | null, refs: string[]): ValidatedAnswer | null {
  const json = parseModelJson(raw)
  if (!json || typeof json.reply !== 'string' || !json.reply.trim()) return null
  const { reply, cited } = validateCitations(json.reply, refs)
  if (!reply) return null
  let clarify: ValidatedAnswer['clarify'] = null
  const rawClarify = json.clarify
  if (rawClarify && typeof rawClarify === 'object' && !Array.isArray(rawClarify)) {
    const record = rawClarify as Record<string, unknown>
    const options = (Array.isArray(record.options) ? record.options : [])
      .map((option) => String(option).replace(/[[\]\s]/g, '').toUpperCase())
      .filter((option, index, all) => refs.includes(option) && all.indexOf(option) === index)
    if (typeof record.question === 'string' && record.question.trim() && options.length >= 2) {
      clarify = { question: record.question.trim(), options }
    }
  }
  return { reply, cited, clarify }
}

export function fallbackReply(meetings: MeetingEvidence[]): string {
  const list = meetings.map((meeting) => `[${meeting.ref}] ${meeting.dateLabel} — ${meeting.title}`).join('; ')
  return `I couldn't put an answer together just now. These meetings look relevant: ${list}.`
}

export const NO_MATCH_REPLY = 'I couldn\'t find a meeting that matches that question. Try the person\'s full name, a topic, or a date.'

// ---------------------------------------------------------------------------
// 5. Orchestration

export type KnowledgeAskerDeps = {
  db: Db
  embedder: EmbeddingProvider | null
  complete?: LlmComplete | null
  now?: () => Date
  /** Budget for all model calls in one ask; parsing gets at most a third. */
  deadlineMs?: number
}

export class KnowledgeAsker {
  private readonly db: Db
  private readonly embedder: EmbeddingProvider | null
  private readonly complete: LlmComplete | null
  private readonly now: () => Date
  private readonly deadlineMs: number

  constructor(deps: KnowledgeAskerDeps) {
    this.db = deps.db
    this.embedder = deps.embedder
    this.complete = deps.complete === undefined ? callOpenAI : deps.complete
    this.now = deps.now ?? (() => new Date())
    this.deadlineMs = deps.deadlineMs ?? DEFAULT_ASK_DEADLINE_MS
  }

  /** One model call that gives up (and aborts the request) after budgetMs. */
  private async boundedComplete(system: string, user: string, budgetMs: number): Promise<string | null> {
    if (!this.complete || budgetMs <= 0) return null
    const complete = this.complete
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const expired = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        console.warn('[knowledge.ask] model call exceeded its time budget', { budgetMs })
        resolve(null)
      }, budgetMs)
    })
    try {
      return await Promise.race([complete(system, user, { signal: controller.signal }), expired])
    } finally {
      clearTimeout(timer)
    }
  }

  async ask(userId: string, input: AskInput): Promise<AskOutcome> {
    if (!userId) throw new Error('KnowledgeAsker requires an owner id')
    const question = input.question.trim()
    const deadline = Date.now() + this.deadlineMs
    const remaining = () => deadline - Date.now()
    const parseComplete: LlmComplete | null = this.complete
      ? (system, user) => this.boundedComplete(system, user, Math.min(remaining(), Math.floor(this.deadlineMs / 3)))
      : null
    const parsed = await parseQuestion(question, parseComplete, this.now())
    const since = input.since ?? parsed.since
    const until = input.until ?? parsed.until

    const { candidates, indexPending, sharedNotes } = await this.findCandidates(userId, question, parsed, since, until)
    // A date guess from the question that rules everything out is dropped, not trusted.
    const usedGuess = !input.since && !input.until && (parsed.since || parsed.until)
    const fallbackSearch = candidates.length === 0 && sharedNotes.length === 0 && usedGuess
      ? await this.findCandidates(userId, question, parsed, null, null)
      : null
    const ranked = (fallbackSearch?.candidates ?? candidates).slice(0, MAX_ASK_MEETINGS)
    const sharedHits = fallbackSearch ? fallbackSearch.sharedNotes : sharedNotes
    const pending = indexPending || Boolean(fallbackSearch?.indexPending)
    if (ranked.length === 0 && sharedHits.length === 0) {
      return { status: 'no_match', response: { reply: NO_MATCH_REPLY, meetings: [], index_pending: pending } }
    }

    const timeZone = await this.timezone(userId)
    const evidence = ranked.length
      ? await this.loadEvidence(userId, ranked, [...parsed.people.flatMap((person) => person.split(/\s+/)), ...parsed.topics], timeZone)
      : []
    evidence.push(...await this.loadSharedNoteEvidence(sharedHits, evidence.length, timeZone))
    if (evidence.length === 0) {
      return { status: 'no_match', response: { reply: NO_MATCH_REPLY, meetings: [], index_pending: pending } }
    }
    const refs = evidence.map((meeting) => meeting.ref)
    const meetingsFor = (cited: string[]) => evidence.map<AskMeeting>((meeting) => ({
      ref: meeting.ref,
      meeting_id: meeting.noteId ? null : meeting.meetingId,
      ...(meeting.noteId ? { note_id: meeting.noteId, author: meeting.author } : {}),
      title: meeting.title,
      started_at: meeting.startedAt,
      participants: meeting.participants,
      app_link: meeting.appLink,
      cited: cited.includes(meeting.ref),
    }))

    let answer: ValidatedAnswer | null = null
    if (this.complete) {
      const prompt = buildAnswerPrompt(question, evidence, formatMeetingDate(this.now().toISOString(), timeZone))
      try {
        answer = validateAnswer(await this.boundedComplete(prompt.system, prompt.user, remaining()), refs)
      } catch (error) {
        console.warn('[knowledge.ask] answer call failed', error instanceof Error ? error.message : error)
      }
    }
    if (!answer) {
      return { status: 'fallback', response: { reply: fallbackReply(evidence), meetings: meetingsFor([]), index_pending: pending } }
    }
    const response: AskResponse = { reply: answer.reply, meetings: meetingsFor(answer.cited), index_pending: pending }
    if (answer.clarify) {
      response.clarify = {
        question: answer.clarify.question,
        options: answer.clarify.options.map((ref) => {
          const meeting = evidence.find((item) => item.ref === ref)!
          return { ref, meeting_id: meeting.noteId ? null : meeting.meetingId, label: `${meeting.dateLabel} — ${meeting.title}` }
        }),
      }
    }
    return { status: 'answered', response }
  }

  private async findCandidates(userId: string, question: string, parsed: ParsedQuestion, since: string | null, until: string | null) {
    const direct = new Map<string, number>()
    if (parsed.people.length) {
      const sessions = await this.listMeetings(userId, since, until)
      const peopleMetadata = await this.peopleMetadata(userId)
      for (const session of sessions) {
        const score = directMatchScore(parsed.people, {
          title: session.title,
          participants: normalizeParticipants(session.participants),
          peopleMetadata: peopleMetadata.get(session.id) ?? [],
        })
        if (score > 0) direct.set(session.id, score)
      }
    }
    const search = await searchKnowledge({
      db: this.db,
      userId,
      embedder: this.embedder,
      params: {
        query: question,
        types: ['meeting_summary', 'meeting_transcript', 'note'],
        since,
        until,
        limit: SEARCH_LIMIT,
        perSource: 3,
      },
    })
    // ORG-007: notes other people shared with the owner are answered from as
    // notes, never through the author's meetings (those stay private).
    const own = search.results.filter((hit) => !hit.shared)
    const sharedNotes = search.results.filter((hit) => hit.shared && hit.source_type === 'note')
    return {
      candidates: rankMeetingCandidates(parsed.people, direct, groupHitsByMeeting(own)),
      indexPending: search.index.pending,
      sharedNotes,
    }
  }

  /** Shared notes become their own evidence blocks, labelled after the meetings. */
  private async loadSharedNoteEvidence(hits: KnowledgeHit[], offset: number, timeZone: string): Promise<MeetingEvidence[]> {
    const byNote = new Map<string, KnowledgeHit[]>()
    for (const hit of hits) {
      if (!hit.author) continue
      byNote.set(hit.source_id, [...(byNote.get(hit.source_id) ?? []), hit])
    }
    const picked = [...byNote.entries()]
      .sort(([, a], [, b]) => (b[0]?.score ?? 0) - (a[0]?.score ?? 0))
      .slice(0, MAX_ASK_SHARED_NOTES)
    const evidence: MeetingEvidence[] = []
    for (const [noteId, noteHits] of picked) {
      const author = noteHits[0].author!
      // The search RPC checked access a moment ago; read only those chunks, from the author's index.
      const { data, error } = await this.db
        .from('knowledge_chunks')
        .select('source_id,chunk_index,content')
        .eq('user_id', author.id)
        .eq('source_type', 'note')
        .eq('source_id', noteId)
        .in('chunk_index', noteHits.map((hit) => hit.chunk_index))
        .limit(3)
      if (error) throw new Error(error.message)
      const bodies = ((data ?? []) as Array<{ content: string }>).map((row) => chunkBody(row.content)).filter(Boolean)
      if (bodies.length === 0) continue
      evidence.push({
        ref: `M${offset + evidence.length + 1}`,
        meetingId: '',
        noteId,
        author: author.name,
        title: noteHits[0].title || 'Untitled note',
        startedAt: noteHits[0].occurred_at,
        dateLabel: formatMeetingDate(noteHits[0].occurred_at, timeZone),
        participants: [],
        people: [],
        headline: null,
        summary: null,
        decisions: [],
        actionItems: [],
        notes: bodies,
        excerpts: [],
        appLink: `/notes/${noteId}`,
      })
    }
    return evidence
  }

  private async listMeetings(userId: string, since: string | null, until: string | null): Promise<SessionRow[]> {
    let query = this.db
      .from('meeting_sessions')
      .select('id,title,started_at,participants')
      .eq('user_id', userId)
      .is('deleted_at', null)
    if (since) query = query.gte('started_at', since)
    if (until) query = query.lt('started_at', until)
    const { data, error } = await query.order('started_at', { ascending: false }).limit(MEETING_LIST_LIMIT)
    if (error) throw new Error(error.message)
    return (data ?? []) as SessionRow[]
  }

  private readonly peopleCache = new Map<string, Promise<Map<string, string[]>>>()

  /** meeting id → people recorded in its summary chunk metadata (KNW-006); read once per owner. */
  private peopleMetadata(userId: string): Promise<Map<string, string[]>> {
    let cached = this.peopleCache.get(userId)
    if (!cached) {
      cached = this.readPeopleMetadata(userId)
      this.peopleCache.set(userId, cached)
      cached.catch(() => this.peopleCache.delete(userId))
    }
    return cached
  }

  private async readPeopleMetadata(userId: string): Promise<Map<string, string[]>> {
    const { data, error } = await this.db
      .from('knowledge_chunks')
      .select('source_id,metadata')
      .eq('user_id', userId)
      .eq('source_type', 'meeting_summary')
      .eq('chunk_index', 0)
      .limit(2_000)
    if (error) throw new Error(error.message)
    const out = new Map<string, string[]>()
    for (const row of (data ?? []) as Array<{ source_id: string; metadata: Record<string, unknown> | null }>) {
      const people = row.metadata?.people
      if (Array.isArray(people)) out.set(row.source_id, people.filter((name): name is string => typeof name === 'string'))
    }
    return out
  }

  private async timezone(userId: string): Promise<string> {
    try {
      const { data } = await this.db.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
      return typeof data?.timezone === 'string' && data.timezone ? data.timezone : 'UTC'
    } catch {
      return 'UTC'
    }
  }

  private async loadEvidence(userId: string, ranked: MeetingCandidate[], terms: string[], timeZone: string): Promise<MeetingEvidence[]> {
    const ids = ranked.map((candidate) => candidate.meetingId)
    const read = async <T>(build: () => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => {
      const { data, error } = await build()
      if (error) throw new Error(error.message)
      return data ?? []
    }
    const [sessions, summaries, items, notes, chunks] = await Promise.all([
      read<SessionRow>(() => this.db.from('meeting_sessions').select('id,title,started_at,participants,deleted_at').eq('user_id', userId).in('id', ids)),
      read<{ meeting_id: string; headline: string | null; summary_markdown: string | null; decisions: unknown; risks: unknown }>(() => this.db
        .from('meeting_summaries').select('meeting_id,headline,summary_markdown,decisions,risks').eq('user_id', userId).in('meeting_id', ids)),
      read<{ meeting_id: string; owner_name: string | null; owner_email: string | null; task: string | null; due_at: string | null; status: string | null }>(() => this.db
        .from('meeting_action_items').select('meeting_id,owner_name,owner_email,task,due_at,status').eq('user_id', userId).in('meeting_id', ids).order('created_at')),
      read<{ id: string; meeting_id: string }>(() => this.db
        .from('notes').select('id,meeting_id').eq('user_id', userId).is('deleted_at', null).in('meeting_id', ids)),
      read<{ source_id: string; chunk_index: number; content: string }>(() => this.db
        .from('knowledge_chunks').select('source_id,chunk_index,content').eq('user_id', userId).eq('source_type', 'meeting_transcript').in('source_id', ids).limit(400)),
    ])
    const live = new Map(sessions.filter((session) => !session.deleted_at).map((session) => [session.id, session]))
    // Note hits made a meeting relevant: bring their text along (owner's live notes only).
    const liveNoteIds = new Set(notes.map((note) => note.id))
    const noteHitIds = [...new Set(ranked.flatMap((candidate) => candidate.hits
      .filter((hit) => hit.source_type === 'note' && liveNoteIds.has(hit.source_id))
      .map((hit) => hit.source_id)))]
    const noteChunks = noteHitIds.length
      ? await read<{ source_id: string; chunk_index: number; content: string }>(() => this.db
        .from('knowledge_chunks').select('source_id,chunk_index,content').eq('user_id', userId).eq('source_type', 'note').in('source_id', noteHitIds).limit(200))
      : []
    const peopleMetadata = await this.peopleMetadata(userId)
    const evidence: MeetingEvidence[] = []
    // The top meetings are chosen by rank, then labelled newest first, so
    // M1..Mn read in date order ("On Nov 16 [M1] … on Oct 20 [M2] …").
    const byDate = [...ranked].sort((a, b) =>
      String(live.get(b.meetingId)?.started_at ?? '').localeCompare(String(live.get(a.meetingId)?.started_at ?? '')))
    for (const candidate of byDate) {
      const session = live.get(candidate.meetingId)
      if (!session) continue
      const summary = summaries.find((row) => row.meeting_id === candidate.meetingId)
      const note = notes.find((row) => row.meeting_id === candidate.meetingId)
      const rankedIndexes = candidate.hits.filter((hit) => hit.source_type === 'meeting_transcript').map((hit) => hit.chunk_index)
      const noteExcerpts = candidate.hits
        .filter((hit) => hit.source_type === 'note')
        .map((hit) => noteChunks.find((chunk) => chunk.source_id === hit.source_id && chunk.chunk_index === hit.chunk_index))
        .filter((chunk): chunk is { source_id: string; chunk_index: number; content: string } => Boolean(chunk))
        .slice(0, 2)
        .map((chunk) => chunkBody(chunk.content))
        .filter(Boolean)
      evidence.push({
        ref: `M${evidence.length + 1}`,
        meetingId: candidate.meetingId,
        title: session.title?.trim() || summary?.headline?.trim() || 'Meeting',
        startedAt: session.started_at,
        dateLabel: formatMeetingDate(session.started_at, timeZone),
        participants: normalizeParticipants(session.participants),
        people: peopleMetadata.get(candidate.meetingId) ?? [],
        headline: summary?.headline?.trim() || null,
        summary: summary?.summary_markdown?.trim() || null,
        decisions: textList(summary?.decisions),
        risks: textList(summary?.risks),
        actionItems: items.filter((item) => item.meeting_id === candidate.meetingId).map(renderActionItem).filter(Boolean),
        notes: noteExcerpts,
        excerpts: pickExcerpts(chunks.filter((chunk) => chunk.source_id === candidate.meetingId), terms, rankedIndexes),
        appLink: note ? `/notes/${note.id}` : '/meetings',
      })
    }
    return evidence
  }
}
