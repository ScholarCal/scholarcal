import { createHash } from 'node:crypto'
import { callOpenAI } from '@/lib/meetings/openai'
import { parseModelJson } from '@/lib/meetings/modelJson'
import { searchKnowledge, type KnowledgeHit } from '@/lib/knowledge/search'
import type { EmbeddingProvider } from '@/lib/knowledge/embeddings'
import type { LlmComplete } from '@/lib/knowledge/answer'
import { prepPrompt, prepQuery, validatePrepCards, type PrepCard, type PrepEvent, type PrepKind, type PrepSource } from './prepCards'

/**
 * CMP-010: finds the owner's notes, meeting summaries and Canvas/calendar
 * items for an upcoming event and condenses them into 2–4 cited cards with
 * one model call. A hash of the event and its matching notes makes repeat
 * requests free: the client sends the hash it already has (`have`) and the
 * server answers `unchanged` without calling the model.
 */

export type PrepResult =
  | { status: 'cards'; hash: string; cards: PrepCard[] }
  | { status: 'unchanged'; hash: string }
  | { status: 'no_notes'; hash: string | null }

export const PREP_SOURCE_TYPES = ['note', 'meeting_summary', 'calendar_event'] as const

const plainTitle = (title: string) => title.toLowerCase().replace(/\[[^\]]*\]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/**
 * A hit counts as a note about the event when its words match or it is
 * semantically close. Other occurrences of the same calendar series (the
 * class itself on other days) carry no notes, so they are dropped; notes and
 * meeting summaries rank ahead of calendar items.
 */
export function relevantHits(hits: KnowledgeHit[], event: Pick<PrepEvent, 'id' | 'title'>): KnowledgeHit[] {
  const own = plainTitle(event.title)
  // A keyword match on one common word ("Methods" of Calculus vs. Python
  // methods) is not about the event: without semantic closeness, a hit must
  // share at least two of the title's words (or its only word).
  const titleWords = [...new Set(own.split(' ').filter((word) => word.length >= 4))]
  const needed = Math.min(2, titleWords.length)
  const kept = hits.filter((hit) => {
    if (hit.source_type === 'calendar_event') {
      // The same series under a slightly different name ("… Meeting" vs "… Meeting (Tentative)").
      const other = plainTitle(hit.title).replace(/\b(tentative|optional)\b/g, '').trim()
      const mine = own.replace(/\b(tentative|optional)\b/g, '').trim()
      if (hit.source_id === event.id || other === mine || (other && (mine.includes(other) || other.includes(mine)))) return false
    }
    if ((hit.similarity ?? 0) >= 0.45) return true
    if (!((hit.keyword_rank ?? 0) > 0)) return false
    const text = plainTitle(hit.title + ' ' + hit.snippet)
    return titleWords.filter((word) => text.includes(word)).length >= needed
  })
  const order = (hit: KnowledgeHit) => (hit.source_type === 'calendar_event' ? 1 : 0)
  return kept.map((hit, index) => ({ hit, index })).sort((a, b) => order(a.hit) - order(b.hit) || a.index - b.index).map(({ hit }) => hit)
}

export function prepSources(hits: KnowledgeHit[]): PrepSource[] {
  return hits.slice(0, 5).map((hit, index) => ({
    ref: `N${index + 1}`,
    type: hit.source_type,
    id: hit.source_id,
    title: hit.title || hit.source_type.replace('_', ' '),
    text: hit.snippet,
    href: hit.links.app,
  }))
}

/** Same event, same day and same matching notes ⇒ same cards. */
export function prepHash(event: Pick<PrepEvent, 'id' | 'title' | 'start_time'>, sources: PrepSource[], day: string): string {
  const body = JSON.stringify([event.id, event.title, event.start_time, day, sources.map((source) => [source.type, source.id, source.text])])
  return createHash('sha256').update(body).digest('base64url').slice(0, 32)
}

// Best effort across requests on one server instance; the client-held hash is
// the durable cache.
const memory = new Map<string, { cards: PrepCard[]; expires: number }>()
const MEMORY_LIMIT = 500

export type PrepDeps = {
  db: unknown
  embedder: EmbeddingProvider | null
  complete?: LlmComplete | null
  /** Called once, right before the model call, so a cached answer costs no quota. Returns false when no quota. */
  reserve: () => Promise<boolean>
  /** Gives the reservation back when the call produced no usable cards. */
  refund: (reason: string) => Promise<void>
  now?: () => Date
  timeoutMs?: number
  /** Whole-request budget (retrieval + model), measured from the call; defaults to PREP_REQUEST_BUDGET_MS. */
  budgetMs?: number
  /** Below this much remaining budget the model is not called (and nothing is reserved). */
  minModelMs?: number
  /** Monotonic-ish clock for the budget; defaults to Date.now. */
  clock?: () => number
}

/** The model call's longest deadline; the route allows 60 s in total. */
export const PREP_MODEL_TIMEOUT_MS = 35_000
/**
 * The whole request (both knowledge searches and the model call) must finish
 * inside this budget, leaving ~10 s of the route's 60 s for the refund and the
 * response, so a slow retrieval can never push a reserved model call past the
 * platform deadline (where no refund could run).
 */
export const PREP_REQUEST_BUDGET_MS = 50_000
/** Not worth reserving quota for a model call with less time than this. */
export const PREP_MIN_MODEL_MS = 5_000

/** Thrown when the request budget runs out; nothing is left reserved. */
export class PrepTimeoutError extends Error {
  constructor(stage: 'retrieval' | 'model') {
    super(`Prep ${stage} exceeded the request budget`)
    this.name = 'PrepTimeoutError'
  }
}

function withinBudget<T>(work: Promise<T>, remainingMs: number): Promise<T> {
  if (remainingMs <= 0) return Promise.reject(new PrepTimeoutError('retrieval'))
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PrepTimeoutError('retrieval')), remainingMs)
  })
  return Promise.race([work, expired]).finally(() => clearTimeout(timer))
}

export async function prepareCards(userId: string, event: PrepEvent, kind: PrepKind, have: string | null, deps: PrepDeps): Promise<PrepResult | { status: 'quota' }> {
  const now = deps.now?.() ?? new Date()
  const clock = deps.clock ?? Date.now
  const deadline = clock() + (deps.budgetMs ?? PREP_REQUEST_BUDGET_MS)
  const day = now.toISOString().slice(0, 10)
  // Notes and summaries are searched on their own first: a class's many
  // calendar occurrences would otherwise fill the page and push them out.
  const query = prepQuery(event)
  const search = (types: Array<(typeof PREP_SOURCE_TYPES)[number]>) => searchKnowledge({
    db: deps.db as any, userId, embedder: deps.embedder, params: { query, types, limit: 6, perSource: 1 },
  })
  // Retrieval runs before any reservation, under the same whole-request
  // deadline as the model call: running out here costs no quota.
  const notes = await withinBudget(search(['note', 'meeting_summary']), deadline - clock())
  const calendar = await withinBudget(search(['calendar_event']), deadline - clock())
  const sources = prepSources(relevantHits([...notes.results, ...calendar.results], event))
  if (!sources.length) return { status: 'no_notes', hash: null }
  const hash = prepHash(event, sources, day)
  if (have && have === hash) return { status: 'unchanged', hash }
  const key = userId + ':' + hash
  const cached = memory.get(key)
  if (cached && cached.expires > now.getTime()) {
    return cached.cards.length ? { status: 'cards', hash, cards: cached.cards } : { status: 'no_notes', hash }
  }
  const complete = deps.complete === undefined ? callOpenAI : deps.complete
  if (!complete) return { status: 'no_notes', hash: null }
  // The model gets what is left of the budget (at most PREP_MODEL_TIMEOUT_MS);
  // with too little left, fail before reserving instead of charging for a
  // call that could outlive the route.
  const minModelMs = deps.minModelMs ?? PREP_MIN_MODEL_MS
  if (deadline - clock() < minModelMs) throw new PrepTimeoutError('model')
  if (!(await deps.reserve())) return { status: 'quota' }
  const modelMs = Math.min(deps.timeoutMs ?? PREP_MODEL_TIMEOUT_MS, deadline - clock())
  let cards: PrepCard[] = []
  try {
    const { system, user } = prepPrompt(event, kind, sources)
    // Finish inside the request budget so a slow model still refunds. The race
    // also covers a client that ignores the abort signal.
    if (modelMs <= 0) throw new PrepTimeoutError('model')
    const signal = AbortSignal.timeout(modelMs)
    const raw = await withinBudget(complete(system, user, { signal }), modelMs).catch((error) => {
      throw error instanceof PrepTimeoutError || signal.aborted ? new PrepTimeoutError('model') : error
    })
    // A failed call (transport, non-2xx, timeout) is not "no cards": nothing is
    // cached, so the next request tries again.
    if (raw == null) throw new Error('Prep model unavailable')
    cards = validatePrepCards(parseModelJson(raw), sources)
  } catch (error) {
    await deps.refund('companion_prep_failed')
    throw error
  }
  if (!cards.length) await deps.refund('companion_prep_empty')
  if (memory.size >= MEMORY_LIMIT) memory.delete(memory.keys().next().value as string)
  memory.set(key, { cards, expires: now.getTime() + 6 * 3600_000 })
  return cards.length ? { status: 'cards', hash, cards } : { status: 'no_notes', hash }
}

export function clearPrepMemory() {
  memory.clear()
}
