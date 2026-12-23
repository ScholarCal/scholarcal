import { toPgVector, type EmbeddingProvider } from './embeddings'
import { KNOWLEDGE_TABLE, KnowledgeIndexer } from './indexer'
import { analyzeQuery, containsWord, type QueryAnalysis } from './queryAnalysis'
import { INBOX_PREFIX, readableCalendarEventIds, type Db } from './sources'
import type { KnowledgeSourceType } from './types'
import { loadAuthors, resolveNoteAccess } from '@/lib/notes/sharing'

/**
 * Agent retrieval over the knowledge index (API-012, API-013).
 *
 * Every call takes an explicit owner id and passes it to the RPC: the public
 * API runs on the service-role client, where RLS does not apply.
 */

export type KnowledgeLinks = {
  /** Public API resource that returns the full record, when one exists. */
  api: string | null
  /** In-app path for a person. */
  app: string | null
}

export type KnowledgeHit = {
  source_type: KnowledgeSourceType
  source_id: string
  chunk_index: number
  title: string
  snippet: string
  occurred_at: string | null
  similarity: number | null
  keyword_rank: number | null
  score: number
  metadata: Record<string, unknown>
  links: KnowledgeLinks
  /**
   * ORG-007: set when the hit is a note someone else wrote and shared with the
   * caller (directly or through an organization). Cite it with the author.
   */
  author?: { id: string; name: string }
  shared?: boolean
}

export type RpcChunk = {
  id: string
  source_type: KnowledgeSourceType
  source_id: string
  chunk_index: number
  content: string
  metadata: Record<string, unknown> | null
  occurred_at: string | null
  similarity: number | null
  keyword_rank?: number | null
  score?: number | null
  /** The chunk's author (the RPC returns other people's readable notes too). */
  owner_user_id?: string | null
}

export function knowledgeLinks(sourceType: KnowledgeSourceType, sourceId: string, metadata: Record<string, unknown> = {}): KnowledgeLinks {
  switch (sourceType) {
    case 'meeting_summary':
    case 'meeting_transcript':
      return { api: `/api/public/v1/meetings/${sourceId}`, app: '/meetings' }
    case 'note':
      return { api: `/api/public/v1/notes/${sourceId}`, app: `/notes/${sourceId}` }
    case 'calendar_event':
      return { api: `/api/public/v1/events/${sourceId}`, app: `/dashboard?event=${encodeURIComponent(sourceId)}` }
    case 'email':
      return sourceId.startsWith(INBOX_PREFIX)
        ? { api: `/api/public/v1/mail/${String(metadata.email_id ?? sourceId.slice(INBOX_PREFIX.length))}`, app: null }
        : { api: null, app: null }
    default:
      return { api: null, app: null }
  }
}

const SNIPPET_CHARS = 320

/** The chunk minus its repeated header, centred on the first query term it contains. */
export function makeSnippet(content: string, query = ''): string {
  const body = content.includes('\n\n') ? content.slice(content.indexOf('\n\n') + 2) : content
  const flat = body.replace(/\s+/g, ' ').trim()
  if (flat.length <= SNIPPET_CHARS) return flat
  const terms = query.toLowerCase().split(/\W+/).filter((term) => term.length >= 3)
  const lower = flat.toLowerCase()
  const hit = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0]
  const start = hit === undefined ? 0 : Math.max(0, hit - Math.floor(SNIPPET_CHARS / 3))
  const slice = flat.slice(start, start + SNIPPET_CHARS)
  return `${start > 0 ? '…' : ''}${slice}${start + SNIPPET_CHARS < flat.length ? '…' : ''}`
}

function toHit(row: RpcChunk, query: string, score: number): KnowledgeHit {
  const metadata = row.metadata ?? {}
  return {
    source_type: row.source_type,
    source_id: row.source_id,
    chunk_index: row.chunk_index,
    title: String(metadata.title ?? ''),
    snippet: makeSnippet(row.content, query),
    occurred_at: row.occurred_at,
    similarity: typeof row.similarity === 'number' ? round(row.similarity) : null,
    keyword_rank: typeof row.keyword_rank === 'number' ? round(row.keyword_rank) : null,
    score: round(score),
    metadata,
    links: knowledgeLinks(row.source_type, row.source_id, metadata),
  }
}

/**
 * ORG-007: the search RPCs also return notes other people shared with the
 * caller (checked in SQL at query time). Mark those hits and name the author.
 */
async function withAuthors<T extends KnowledgeHit & { owner_user_id?: string | null }>(db: Db, userId: string, hits: T[]): Promise<T[]> {
  const others = [...new Set(hits.map((hit) => hit.owner_user_id).filter((id): id is string => Boolean(id) && id !== userId))]
  if (others.length === 0) return hits
  const authors = await loadAuthors(db, others)
  return hits.map((hit) => {
    if (!hit.owner_user_id || hit.owner_user_id === userId) return hit
    const author = authors.get(hit.owner_user_id) ?? { id: hit.owner_user_id, name: 'A ScholarCal user' }
    return { ...hit, author, shared: true, metadata: { ...hit.metadata, shared: true, author_name: author.name } }
  })
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** At most `perSource` chunks per source, keeping rank order. */
export function capPerSource<T extends { source_type: string; source_id: string }>(rows: T[], perSource: number): T[] {
  const seen = new Map<string, number>()
  return rows.filter((row) => {
    const key = `${row.source_type}:${row.source_id}`
    const count = seen.get(key) ?? 0
    if (count >= perSource) return false
    seen.set(key, count + 1)
    return true
  })
}

/**
 * Person-aware re-ranking (KNW-007). The SQL blend rewards how often a word
 * occurs, so a recording that says "golden visa" twenty times outranks the
 * meeting *with* Isaac Golden. When the query names someone, a whole-word
 * match where meetings record who they involved — people/participants
 * metadata, the title, the chunk header — or a capitalised mention in a
 * summary is worth more than incidental transcript mentions, and summaries
 * get a small prior over transcripts. Queries that name nobody keep the SQL
 * order exactly.
 */
export const PERSON_RANKING = {
  people: 0.35,
  title: 0.3,
  header: 0.25,
  summaryMention: 0.15,
  summaryPrior: 0.05,
} as const

const SUMMARY_LIKE: readonly string[] = ['meeting_summary', 'note']

function metadataPeople(metadata: Record<string, unknown>): string[] {
  const names: string[] = []
  if (Array.isArray(metadata.people)) for (const name of metadata.people) if (typeof name === 'string') names.push(name)
  if (Array.isArray(metadata.participants)) {
    for (const participant of metadata.participants) {
      if (!participant || typeof participant !== 'object') continue
      const { name, email } = participant as Record<string, unknown>
      if (typeof name === 'string') names.push(name)
      if (typeof email === 'string') names.push(email.split('@')[0].replace(/[._-]+/g, ' '))
    }
  }
  return names
}

function splitChunk(content: string): { header: string; body: string } {
  const at = content.indexOf('\n\n')
  return at < 0 ? { header: '', body: content } : { header: content.slice(0, at), body: content.slice(at + 2) }
}

/**
 * Which query words refer to a person: capitalised non-filler words, plus any
 * content word that is a whole word of someone recorded in these hits' people
 * metadata (so a lowercase "golden" still counts once a meeting names Golden).
 */
export function personTerms(analysis: QueryAnalysis, rows: Array<{ metadata: Record<string, unknown> | null }>): string[] {
  const terms = new Set(analysis.properNouns.map((noun) => noun.toLowerCase()))
  const people = rows.flatMap((row) => metadataPeople(row.metadata ?? {}))
  for (const keyword of analysis.keywords) {
    if (keyword.length >= 3 && people.some((name) => containsWord(name, keyword))) terms.add(keyword)
  }
  return [...terms]
}

function share(terms: string[], matches: (term: string) => boolean): number {
  return terms.length ? terms.filter(matches).length / terms.length : 0
}

export function rankKnowledgeHits<T extends Pick<RpcChunk, 'metadata' | 'content' | 'score' | 'similarity'> & { source_type: KnowledgeSourceType | 'product' }>(rows: T[], analysis: QueryAnalysis): Array<T & { rank_score: number }> {
  const base = (row: T) => Number(row.score ?? row.similarity ?? 0)
  const terms = personTerms(analysis, rows)
  if (terms.length === 0) return rows.map((row) => ({ ...row, rank_score: base(row) }))
  const scored = rows.map((row, position) => {
    const metadata = row.metadata ?? {}
    const people = metadataPeople(metadata).join(' | ')
    const title = [metadata.title, metadata.meeting_title].filter((value) => typeof value === 'string').join(' | ')
    const { header, body } = splitChunk(row.content)
    const structured = Math.max(
      PERSON_RANKING.people * share(terms, (term) => containsWord(people, term)),
      PERSON_RANKING.title * share(terms, (term) => containsWord(title, term)),
      PERSON_RANKING.header * share(terms, (term) => containsWord(header, term)),
    )
    const summaryLike = SUMMARY_LIKE.includes(row.source_type)
    // In prose, only the capitalised form counts as naming someone.
    const mention = summaryLike
      ? PERSON_RANKING.summaryMention * share(terms, (term) => containsWord(body, term[0].toUpperCase() + term.slice(1), true))
      : 0
    const prior = row.source_type === 'meeting_summary' ? PERSON_RANKING.summaryPrior : 0
    return { row: { ...row, rank_score: base(row) + structured + mention + prior }, position }
  })
  scored.sort((a, b) => b.row.rank_score - a.row.rank_score || a.position - b.position)
  return scored.map((entry) => entry.row)
}

/** Rows fetched from the RPC before re-ranking, so a boosted hit below the page cut can move up. */
export function rankingPoolSize(limit: number): number {
  return Math.min(50, Math.max(limit * 3, 30))
}

export type SearchParams = {
  query: string
  types?: KnowledgeSourceType[] | null
  since?: string | null
  until?: string | null
  limit?: number
  perSource?: number
}

export type SearchResult = {
  mode: 'hybrid' | 'keyword'
  results: KnowledgeHit[]
  index: { refreshed: number; pending: boolean }
}

/** Bounded catch-up on the owner's dirty sources before reading (KNW-004). */
const DRAIN_BEFORE_READ = { maxSources: 25, budgetMs: 4_000 }

async function refreshOwnerIndex(indexer: KnowledgeIndexer, userId: string) {
  if (!indexer.canEmbed) return { refreshed: 0, pending: (await indexer.pendingCount(userId)) > 0 }
  try {
    const drained = await indexer.drainQueue({ userId, ...DRAIN_BEFORE_READ })
    // Pending comes from the queue itself after draining: a full batch that
    // emptied the queue is complete, while failed, leased or backed-off
    // entries are still queued and keep pending true.
    const pending = drained.failed > 0 || (await indexer.pendingCount(userId)) > 0
    return { refreshed: drained.processed, pending }
  } catch (error) {
    console.warn('[knowledge] index refresh before read failed', error instanceof Error ? error.message : error)
    return { refreshed: 0, pending: true }
  }
}

export async function searchKnowledge({
  db,
  userId,
  embedder,
  params,
  indexer = new KnowledgeIndexer(db, embedder),
}: {
  db: Db
  userId: string
  embedder: EmbeddingProvider | null
  params: SearchParams
  indexer?: KnowledgeIndexer
}): Promise<SearchResult> {
  if (!userId) throw new Error('searchKnowledge requires an owner id')
  const index = await refreshOwnerIndex(indexer, userId)
  const limit = Math.min(Math.max(params.limit ?? 10, 1), 50)
  const perSource = Math.min(Math.max(params.perSource ?? 2, 1), 50)
  const analysis = analyzeQuery(params.query)

  let embedding: number[] | null = null
  if (embedder) {
    try {
      // The embedding sees the whole question (its intent); keyword matching
      // sees only its content words (KNW-007).
      ;[embedding] = await embedder.embed([params.query])
    } catch (error) {
      console.warn('[knowledge] query embedding failed; keyword-only search', error instanceof Error ? error.message : error)
    }
  }

  const { data, error } = await db.rpc('search_knowledge_chunks', {
    match_user_id: userId,
    query_embedding: embedding ? toPgVector(embedding) : null,
    query_text: analysis.keywordQuery,
    // The RPC caps chunks per source before applying the limit, so a long
    // transcript cannot crowd other sources out of the page. A wider pool
    // than the page leaves room for the person-aware re-ranking below.
    match_count: rankingPoolSize(limit),
    max_per_source: perSource,
    filter_source_types: params.types?.length ? params.types : null,
    filter_since: params.since ?? null,
    filter_until: params.until ?? null,
  })
  if (error) throw new Error(error.message)

  // Per-source cap already applied in SQL; kept as a guard on the response shape.
  const ranked = rankKnowledgeHits(capPerSource((data ?? []) as RpcChunk[], perSource), analysis).slice(0, limit)
  const hits = ranked.map((row) => ({ ...toHit(row, analysis.keywordQuery, row.rank_score), owner_user_id: row.owner_user_id ?? null }))
  return {
    mode: embedding ? 'hybrid' : 'keyword',
    results: (await withAuthors(db, userId, hits)).map(({ owner_user_id: _owner, ...hit }) => hit),
    index,
  }
}

export type RelatedReason = 'semantic' | 'same_meeting' | 'same_time'

export type RelatedHit = KnowledgeHit & { reasons: RelatedReason[] }

export type RelatedResult = {
  anchor: { source_type: KnowledgeSourceType; source_id: string; title: string; occurred_at: string | null }
  related: RelatedHit[]
  index: { refreshed: number; pending: boolean }
} | null

const SAME_TIME_WINDOW_MS = 60 * 60 * 1000
const STRUCTURAL_SCORE: Record<Exclude<RelatedReason, 'semantic'>, number> = { same_meeting: 0.95, same_time: 0.85 }
const TIMED_TYPES: KnowledgeSourceType[] = ['meeting_summary', 'meeting_transcript', 'calendar_event']

function meetingIdOf(sourceType: KnowledgeSourceType, sourceId: string, metadata: Record<string, unknown>): string | null {
  if (sourceType === 'meeting_summary' || sourceType === 'meeting_transcript') return sourceId
  return typeof metadata.meeting_id === 'string' ? metadata.meeting_id : null
}

/**
 * What else in the owner's data is about the same thing as this source:
 * nearest chunks from other sources by mean embedding, plus structural links
 * the embedding cannot see — the same meeting (summary, transcript, its note)
 * and, for meetings and events, whatever happened within an hour of it.
 */
export async function findRelated({
  db,
  userId,
  embedder,
  sourceType,
  sourceId,
  types,
  limit = 10,
  indexer = new KnowledgeIndexer(db, embedder),
}: {
  db: Db
  userId: string
  embedder: EmbeddingProvider | null
  sourceType: KnowledgeSourceType
  sourceId: string
  types?: KnowledgeSourceType[] | null
  limit?: number
  indexer?: KnowledgeIndexer
}): Promise<RelatedResult> {
  if (!userId) throw new Error('findRelated requires an owner id')
  const index = await refreshOwnerIndex(indexer, userId)
  const cap = Math.min(Math.max(limit, 1), 50)

  const { data: anchorRows, error: anchorError } = await db
    .from(KNOWLEDGE_TABLE)
    .select('source_type,source_id,chunk_index,metadata,occurred_at')
    .eq('user_id', userId)
    .eq('source_type', sourceType)
    .eq('source_id', sourceId)
    .order('chunk_index')
    .limit(1)
  if (anchorError) throw new Error(anchorError.message)
  let anchor = (anchorRows ?? [])[0] as { metadata: Record<string, unknown> | null; occurred_at: string | null } | undefined
  // ORG-007: a note someone shared with the caller can be the anchor too,
  // read from its author's index after a live access check.
  if (!anchor && sourceType === 'note') {
    const access = await resolveNoteAccess(db, userId, sourceId).catch(() => null)
    if (access && access.note.user_id !== userId) {
      const { data: sharedRows, error: sharedError } = await db
        .from(KNOWLEDGE_TABLE)
        .select('source_type,source_id,chunk_index,metadata,occurred_at')
        .eq('user_id', access.note.user_id)
        .eq('source_type', 'note')
        .eq('source_id', sourceId)
        .order('chunk_index')
        .limit(1)
      if (sharedError) throw new Error(sharedError.message)
      anchor = (sharedRows ?? [])[0] as typeof anchor
    }
  }
  if (!anchor) return null
  // An event in a shared calendar the owner has left is not theirs to read.
  if (sourceType === 'calendar_event' && !(await readableCalendarEventIds(db, userId, [sourceId])).has(sourceId)) return null
  const anchorMetadata = anchor.metadata ?? {}
  const allowed = (type: KnowledgeSourceType) => !types?.length || types.includes(type)

  const merged = new Map<string, RelatedHit>()
  const owners = new Map<string, string>()
  const consider = (row: RpcChunk, reason: RelatedReason, score: number) => {
    if (row.owner_user_id) owners.set(`${row.source_type}:${row.source_id}`, row.owner_user_id)
    if (row.source_type === sourceType && row.source_id === sourceId) return
    if (!allowed(row.source_type)) return
    const key = `${row.source_type}:${row.source_id}`
    const existing = merged.get(key)
    if (existing) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason)
      if (score > existing.score) {
        const similarity = existing.similarity
        Object.assign(existing, { ...toHit(row, '', score), reasons: existing.reasons })
        existing.similarity = existing.similarity ?? similarity
      } else if (existing.similarity === null && typeof row.similarity === 'number') {
        existing.similarity = round(row.similarity)
      }
      return
    }
    merged.set(key, { ...toHit(row, '', score), reasons: [reason] })
  }

  const { data: semantic, error: semanticError } = await db.rpc('match_related_knowledge', {
    match_user_id: userId,
    anchor_source_type: sourceType,
    anchor_source_id: sourceId,
    match_count: Math.min(cap * 4, 100),
    filter_source_types: types?.length ? types : null,
  })
  if (semanticError) throw new Error(semanticError.message)
  for (const row of (semantic ?? []) as RpcChunk[]) consider(row, 'semantic', Number(row.similarity ?? 0))

  const columns = 'id,source_type,source_id,chunk_index,content,metadata,occurred_at'
  const meetingId = meetingIdOf(sourceType, sourceId, anchorMetadata)
  if (meetingId) {
    const { data: sameMeeting, error } = await db
      .from(KNOWLEDGE_TABLE)
      .select(columns)
      .eq('user_id', userId)
      .eq('metadata->>meeting_id', meetingId)
      .eq('chunk_index', 0)
      .limit(20)
    if (error) throw new Error(error.message)
    for (const row of (sameMeeting ?? []) as RpcChunk[]) consider({ ...row, similarity: null }, 'same_meeting', STRUCTURAL_SCORE.same_meeting)
  }

  const anchorTime = anchor.occurred_at ? new Date(anchor.occurred_at).getTime() : NaN
  if (TIMED_TYPES.includes(sourceType) && Number.isFinite(anchorTime)) {
    const { data: sameTime, error } = await db
      .from(KNOWLEDGE_TABLE)
      .select(columns)
      .eq('user_id', userId)
      .in('source_type', TIMED_TYPES)
      .eq('chunk_index', 0)
      .gte('occurred_at', new Date(anchorTime - SAME_TIME_WINDOW_MS).toISOString())
      .lte('occurred_at', new Date(anchorTime + SAME_TIME_WINDOW_MS).toISOString())
      .limit(20)
    if (error) throw new Error(error.message)
    for (const row of (sameTime ?? []) as RpcChunk[]) consider({ ...row, similarity: null }, 'same_time', STRUCTURAL_SCORE.same_time)
  }

  // The RPC filters by current calendar access; the structural reads above
  // come straight from the index, so apply the same rule to them here.
  const eventIds = [...merged.values()].filter((hit) => hit.source_type === 'calendar_event').map((hit) => hit.source_id)
  if (eventIds.length) {
    const readable = await readableCalendarEventIds(db, userId, eventIds)
    for (const [key, hit] of merged) {
      if (hit.source_type === 'calendar_event' && !readable.has(hit.source_id)) merged.delete(key)
    }
  }

  const ordered = [...merged.entries()]
    .sort(([, a], [, b]) => b.score - a.score || (b.occurred_at ?? '').localeCompare(a.occurred_at ?? ''))
    .slice(0, cap)
    .map(([key, hit]) => ({ ...hit, owner_user_id: owners.get(key) ?? null }))
  const related = (await withAuthors(db, userId, ordered)).map(({ owner_user_id: _owner, ...hit }) => hit as RelatedHit)
  return {
    anchor: {
      source_type: sourceType,
      source_id: sourceId,
      title: String(anchorMetadata.title ?? ''),
      occurred_at: anchor.occurred_at,
    },
    related,
    index,
  }
}
