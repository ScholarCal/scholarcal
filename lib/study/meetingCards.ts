/**
 * STD-009: AI-written study cards for meetings.
 *
 * Meeting notes are long and conversational, so the line rules in
 * flashcards.ts rarely find a short fact or formula in them. Once a meeting's
 * summary is ready, one model call reads the transcript and writes up to ten
 * short cards (a fact or a formula, at most three sentences) and a short topic.
 * The topic labels cards from notes titled like "Meeting — 11/3/2026" when no
 * calendar event names the meeting (STD-008).
 *
 * Cards are stored once per meeting in meeting_study_cards. Writing them is
 * best effort: a missing key, a failed call or an unusable reply leaves the
 * meeting's note on the rule-based cards and never fails the summary.
 */
import { after } from 'next/server'
import { isAiAllowed } from '@/lib/privacy/aiConsent'
import { DEFAULT_CHAT_MODEL } from '@/lib/llm'
import { createAdminClient } from '@/lib/supabase/admin'
import { callOpenAI } from '@/lib/meetings/openai'
import { parseModelJson } from '@/lib/meetings/modelJson'
import { MAX_BACK, shortAnswer } from './flashcards'

export const MAX_MEETING_CARDS = 10
/** The card call has its own budget, well inside the processing route's 60 s. */
export const MEETING_CARDS_TIMEOUT_MS = 40_000
const MAX_FRONT = 160
const MAX_TOPIC = 80

export type MeetingCardKind = 'fact' | 'formula'
export type MeetingStudyCard = { kind: MeetingCardKind; front: string; back: string }
export type MeetingStudyCards = { topic: string | null; cards: MeetingStudyCard[] }

export const MEETING_CARDS_SYSTEM_PROMPT = `You write study flashcards from a meeting or lecture transcript recorded by a student.

Return a JSON object with exactly these fields:
- "topic": what the meeting covered, 2 to 6 words, like a course or subject name ("Bayes' theorem", "Thesis advising: methods chapter"). No dates.
- "cards": at most ${MAX_MEETING_CARDS} flashcards worth remembering. Each card is {"kind": "fact" | "formula", "front": ..., "back": ...}.
  - A formula card's back is the formula itself, e.g. front "Kinetic energy", back "KE = 1/2 m v^2".
  - A fact card's front is a short term or topic (not a question, e.g. \"Prior\"); its back states the fact in at most three short sentences, readable on its own.
  - Only include things that were actually said or taught. Skip logistics (audio, uploads, scheduling), small talk and anything personal.
  - If nothing is worth a card, return an empty array.

Respond ONLY with valid JSON, no markdown fences or extra text.`

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max).trim() : ''
}

/**
 * The model's reply as cards that obey the STD-001 size rules, or null when
 * the reply is not usable at all. Pure, so it is tested without a model.
 */
export function parseMeetingStudyCards(raw: string | null | undefined): MeetingStudyCards | null {
  const parsed = raw ? parseModelJson(raw) : null
  if (!parsed || !Array.isArray(parsed.cards)) return null
  const topic = text(parsed.topic, MAX_TOPIC) || null
  const seen = new Set<string>()
  const cards: MeetingStudyCard[] = []
  for (const item of parsed.cards as unknown[]) {
    if (cards.length >= MAX_MEETING_CARDS) break
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    const kind: MeetingCardKind = entry.kind === 'formula' ? 'formula' : 'fact'
    const front = text(entry.front, MAX_FRONT)
    const rawBack = text(entry.back, 2_000)
    // A formula is kept whole; a fact is cut to three sentences (STD-001).
    const back = kind === 'formula' ? (rawBack.length <= MAX_BACK ? rawBack : '') : shortAnswer(rawBack) ?? ''
    const dedupe = front.toLowerCase()
    if (!front || !back || seen.has(dedupe)) continue
    seen.add(dedupe)
    cards.push({ kind, front, back })
  }
  return { topic, cards }
}

/** Cards as stored in meeting_study_cards.cards, read defensively. */
export function readStoredMeetingCards(value: unknown): MeetingStudyCard[] {
  if (!Array.isArray(value)) return []
  return parseMeetingStudyCards(JSON.stringify({ cards: value }))?.cards ?? []
}

/** The model behind the writer, so tests and other providers can stand in. */
export interface MeetingCardModel {
  readonly name: string | null
  write(transcript: string): Promise<string | null>
}

export class OpenAIMeetingCardModel implements MeetingCardModel {
  readonly name: string | null = DEFAULT_CHAT_MODEL
  constructor(private readonly timeoutMs = MEETING_CARDS_TIMEOUT_MS) {}
  write(transcript: string): Promise<string | null> {
    return callOpenAI(MEETING_CARDS_SYSTEM_PROMPT, transcript, {
      signal: AbortSignal.timeout(this.timeoutMs),
      transcriptTask: { sharedTranscriptPrefix: true },
    })
  }
}

export class MeetingStudyCardWriter {
  constructor(private readonly db: any, private readonly model: MeetingCardModel = new OpenAIMeetingCardModel()) {}

  /**
   * Writes the meeting's cards; resolves to what was saved, or null. Never throws.
   * With insertOnly (backfill), an existing row is never replaced, so cards the
   * owner may already have graded keep their prompts.
   */
  async write({ meetingId, userId, transcript, insertOnly = false }: { meetingId: string; userId: string; transcript: string; insertOnly?: boolean }): Promise<MeetingStudyCards | null> {
    try {
      if (!transcript.trim()) return null
      const result = parseMeetingStudyCards(await this.model.write(transcript))
      if (!result) return null
      const { error } = await this.db.from('meeting_study_cards').upsert({
        meeting_id: meetingId,
        user_id: userId,
        topic: result.topic,
        cards: result.cards,
        model: this.model.name,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'meeting_id', ignoreDuplicates: insertOnly })
      if (error) {
        console.warn('[study] Could not save meeting study cards', { meetingId, message: error.message })
        return null
      }
      return result
    } catch (error) {
      console.warn('[study] Meeting study cards failed', { meetingId, message: error instanceof Error ? error.message : String(error) })
      return null
    }
  }
}

export type MeetingStudyCardJob = { meetingId: string; userId: string; transcript: string }

/**
 * Runs the writer after the response is sent, so the card call never delays
 * recommendations, action items or the meeting's note. The table is written
 * only by the service role (owners can read, not write), so the job uses the
 * server-only admin client, scoped to the meeting and owner the summary
 * pipeline already verified, never the caller's RLS-bound client.
 */
export function scheduleMeetingStudyCards(
  job: MeetingStudyCardJob,
  deps: { createDb?: () => any; model?: MeetingCardModel; schedule?: (task: () => Promise<void>) => void } = {},
): void {
  if (!job.transcript.trim() || !job.meetingId || !job.userId) return
  const run = async () => {
    try {
      if (!(await isAiAllowed(job.userId))) return
      const db = (deps.createDb ?? createAdminClient)()
      await new MeetingStudyCardWriter(db, deps.model).write(job)
    } catch (error) {
      console.warn('[study] Meeting study cards were not scheduled', { meetingId: job.meetingId, message: error instanceof Error ? error.message : String(error) })
    }
  }
  const schedule = deps.schedule ?? ((task: () => Promise<void>) => {
    try {
      after(task)
    } catch {
      // Outside a request scope (scripts, workers, tests): run detached.
      void task()
    }
  })
  schedule(run)
}

/** Meetings this process is backfilling now. */
const backfillsInFlight = new Set<string>()

/** Meetings backfilled per deck load: a few at a time keeps each load cheap. */
export const MEETING_CARDS_BACKFILL_BATCH = 3

/**
 * STD-009 backfill: meetings summarized before AI cards existed get them the
 * next times the owner's deck loads, a few per load, after the response. A
 * meeting with no transcript is marked with an empty row so it is not tried
 * again; a failed model call leaves no row, so it is retried on a later load.
 */
export function backfillMeetingStudyCards(
  { userId, meetingIds }: { userId: string; meetingIds: string[] },
  deps: { createDb?: () => any; model?: MeetingCardModel; schedule?: (task: () => Promise<void>) => void } = {},
): void {
  // Claim each meeting in this process, so two deck loads close together
  // (Quick notes, then Flashcards) do not both call the model for it.
  const ids = [...new Set(meetingIds)].filter((id) => !backfillsInFlight.has(id)).slice(0, MEETING_CARDS_BACKFILL_BATCH)
  if (!userId || ids.length === 0) return
  for (const id of ids) backfillsInFlight.add(id)
  const run = async () => {
    if (!(await isAiAllowed(userId))) { for (const id of ids) backfillsInFlight.delete(id); return }
    let db: any
    try { db = (deps.createDb ?? createAdminClient)() } catch { for (const id of ids) backfillsInFlight.delete(id); return }
    for (const meetingId of ids) {
      try {
        // Another load (or the summary pipeline) may have written it since this deck was read.
        const existing = await db.from('meeting_study_cards').select('meeting_id').eq('meeting_id', meetingId).maybeSingle()
        if (existing.error || existing.data) continue
        const { data, error } = await db.from('meeting_transcript_segments').select('text')
          .eq('meeting_id', meetingId).eq('user_id', userId).order('segment_index', { ascending: true })
        if (error) continue
        const transcript = (data ?? []).map((row: { text?: unknown }) => String(row.text ?? '')).filter(Boolean).join('\n')
        if (!transcript.trim()) {
          await db.from('meeting_study_cards').upsert({ meeting_id: meetingId, user_id: userId, topic: null, cards: [], model: null, updated_at: new Date().toISOString() }, { onConflict: 'meeting_id', ignoreDuplicates: true })
          continue
        }
        await new MeetingStudyCardWriter(db, deps.model).write({ meetingId, userId, transcript, insertOnly: true })
      } catch (error) {
        console.warn('[study] Meeting study card backfill failed', { meetingId, message: error instanceof Error ? error.message : String(error) })
      } finally {
        backfillsInFlight.delete(meetingId)
      }
    }
  }
  const schedule = deps.schedule ?? ((task: () => Promise<void>) => {
    try { after(task) } catch { void task() }
  })
  schedule(run)
}
