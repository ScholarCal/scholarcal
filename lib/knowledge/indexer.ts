import { estimateTokens, hashContent } from './chunker'
import type { EmbeddingProvider } from './embeddings'
import { createDefaultSourceRegistry, selectAll, type Db, type KnowledgeSourceRegistry } from './sources'
import { isKnowledgeSourceType, type KnowledgeChunkRow, type KnowledgeDocument, type KnowledgeSourceType } from './types'

/**
 * Writes the knowledge index (KNW-002..003).
 *
 * - Chunks are keyed (user, source_type, source_id, chunk_index) and carry a
 *   sha256 of their content; a chunk whose hash is unchanged and already has
 *   an embedding is never re-embedded (metadata-only changes are patched
 *   without an embedding call).
 * - A source that shrank loses its trailing chunks; a source that is gone
 *   (deleted, soft-deleted, canceled) loses all of them.
 * - Embedding calls are batched (<= 100 inputs per request) with bounded
 *   concurrency inside the provider.
 * - Writes are compare-and-set (KNW-004): a source is claimed in the queue
 *   before it is loaded, and its chunks are replaced in one transaction by
 *   the knowledge_apply_source RPC only while that claim is still current. A
 *   source write meanwhile voids the claim (the enqueue trigger resets it), so
 *   an older snapshot can never overwrite a newer one; the refused source stays
 *   queued for the next drain.
 */

export const KNOWLEDGE_TABLE = 'knowledge_chunks'
export const KNOWLEDGE_QUEUE_TABLE = 'knowledge_index_queue'
const LOAD_BATCH = 100
const RETRY_BASE_MS = 30_000
const RETRY_MAX_MS = 6 * 60 * 60 * 1000

/**
 * Delay before retrying an entry that has failed `attempts` times: 30 s,
 * doubling, capped at 6 h. Failed entries are never dropped — a recovered
 * embedding provider picks them up on the next due drain, and the backfill
 * (or its `--retry-failed`) can retry them immediately.
 */
export function retryDelayMs(attempts: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** Math.max(attempts - 1, 0), RETRY_MAX_MS)
}
/** A claimed entry is not handed to another drain for this long (duplicate-work guard only). */
export const CLAIM_LEASE_SECONDS = 300
/** Parallel per-source apply RPCs. */
const APPLY_CONCURRENCY = 8

export type IndexStats = {
  sources: number
  removedSources: number
  chunks: number
  tokens: number
  embeddedChunks: number
  embeddedTokens: number
  metadataUpdates: number
  deletedChunks: number
  skippedUnchanged: number
  /** Sources whose write was refused because they changed while being indexed (left queued). */
  staleSkipped: number
}

export function emptyStats(): IndexStats {
  return {
    sources: 0,
    removedSources: 0,
    chunks: 0,
    tokens: 0,
    embeddedChunks: 0,
    embeddedTokens: 0,
    metadataUpdates: 0,
    deletedChunks: 0,
    skippedUnchanged: 0,
    staleSkipped: 0,
  }
}

export function addStats(into: IndexStats, add: IndexStats): IndexStats {
  for (const key of Object.keys(into) as Array<keyof IndexStats>) into[key] += add[key]
  return into
}

type ExistingChunk = {
  source_id: string
  chunk_index: number
  content_hash: string
  metadata: Record<string, unknown> | null
  occurred_at: string | null
  embedded_at: string | null
}

export type IndexPlan = {
  embed: KnowledgeChunkRow[]
  metadataOnly: KnowledgeChunkRow[]
  /** source ids whose every chunk must go. */
  removeSources: string[]
  /** source id → first chunk_index that no longer exists. */
  truncate: Map<string, number>
  /** source id → how many chunks it has now (0 = gone). */
  chunkCount: Map<string, number>
  stats: IndexStats
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b
  return new Date(a).getTime() === new Date(b).getTime()
}

export function buildChunkRows(userId: string, document: KnowledgeDocument): KnowledgeChunkRow[] {
  return document.chunks.map((chunk, index) => ({
    user_id: userId,
    source_type: document.sourceType,
    source_id: document.sourceId,
    chunk_index: index,
    content: chunk.content,
    content_hash: hashContent(chunk.content),
    metadata: { ...document.metadata, ...(chunk.metadata ?? {}) },
    occurred_at: document.occurredAt,
  }))
}

/** Pure diff of wanted chunks against stored ones — what to embed, patch and delete. */
export function planIndexChanges(
  userId: string,
  sourceIds: string[],
  documents: Map<string, KnowledgeDocument | null>,
  existing: ExistingChunk[],
): IndexPlan {
  const stats = emptyStats()
  const stored = new Map<string, ExistingChunk>()
  const storedCount = new Map<string, number>()
  for (const chunk of existing) {
    stored.set(`${chunk.source_id}#${chunk.chunk_index}`, chunk)
    storedCount.set(chunk.source_id, Math.max(storedCount.get(chunk.source_id) ?? 0, chunk.chunk_index + 1))
  }

  const plan: IndexPlan = { embed: [], metadataOnly: [], removeSources: [], truncate: new Map(), chunkCount: new Map(), stats }
  for (const sourceId of sourceIds) {
    const document = documents.get(sourceId) ?? null
    plan.chunkCount.set(sourceId, document?.chunks.length ?? 0)
    if (!document || document.chunks.length === 0) {
      if (storedCount.has(sourceId)) {
        plan.removeSources.push(sourceId)
        stats.removedSources += 1
      }
      continue
    }
    stats.sources += 1
    const rows = buildChunkRows(userId, document)
    for (const row of rows) {
      stats.chunks += 1
      const tokens = estimateTokens(row.content)
      stats.tokens += tokens
      const previous = stored.get(`${row.source_id}#${row.chunk_index}`)
      if (!previous || previous.content_hash !== row.content_hash || !previous.embedded_at) {
        plan.embed.push(row)
        stats.embeddedChunks += 1
        stats.embeddedTokens += tokens
      } else if (
        stableJson(previous.metadata ?? {}) !== stableJson(row.metadata)
        || !sameInstant(previous.occurred_at, row.occurred_at)
      ) {
        plan.metadataOnly.push(row)
        stats.metadataUpdates += 1
      } else {
        stats.skippedUnchanged += 1
      }
    }
    const previousCount = storedCount.get(sourceId) ?? 0
    if (previousCount > rows.length) {
      plan.truncate.set(sourceId, rows.length)
      stats.deletedChunks += previousCount - rows.length
    }
  }
  for (const sourceId of plan.removeSources) stats.deletedChunks += storedCount.get(sourceId) ?? 0
  return plan
}

export type IndexOptions = {
  dryRun?: boolean
  /** Dry run before the migration exists: treat the index as empty instead of reading it. */
  assumeEmptyIndex?: boolean
  /** Queue claims already held (drain); otherwise the sources are claimed here. */
  claims?: Map<string, string>
}

export type DrainOptions = {
  userId?: string
  maxSources?: number
  /** Stop starting new groups after this many ms. */
  budgetMs?: number
}

export type DrainResult = { processed: number; failed: number; remaining: boolean; stats: IndexStats }

type ClaimedRow = {
  user_id: string
  source_type: string
  source_id: string
  claim_token: string
  attempts: number
}

type ApplyChunk = {
  chunk_index: number
  content: string
  content_hash: string
  metadata: Record<string, unknown>
  occurred_at: string | null
  /** null = metadata only: keep the stored vector if the hash still matches. */
  embedding: number[] | null
}

async function eachLimited<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await run(items[next++])
  })
  await Promise.all(workers)
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500)
}

export class KnowledgeIndexer {
  constructor(
    private readonly db: Db,
    private readonly embedder: EmbeddingProvider | null,
    private readonly sources: KnowledgeSourceRegistry = createDefaultSourceRegistry(),
  ) {}

  get canEmbed(): boolean {
    return this.embedder !== null
  }

  private async loadExisting(userId: string, sourceType: KnowledgeSourceType, sourceIds: string[]): Promise<ExistingChunk[]> {
    return selectAll<ExistingChunk>((from, to) => this.db
      .from(KNOWLEDGE_TABLE)
      .select('source_id,chunk_index,content_hash,metadata,occurred_at,embedded_at')
      .eq('user_id', userId)
      .eq('source_type', sourceType)
      .in('source_id', sourceIds)
      .order('source_id')
      .order('chunk_index')
      .range(from, to))
  }

  /**
   * Bring the index in line with the current state of these sources. Without
   * an embedding provider nothing is written (a dry run still reports).
   */
  async indexSources(
    userId: string,
    sourceType: KnowledgeSourceType,
    sourceIds: string[],
    options: IndexOptions = {},
  ): Promise<IndexStats> {
    const total = emptyStats()
    const unique = [...new Set(sourceIds)]
    for (let i = 0; i < unique.length; i += LOAD_BATCH) {
      const batch = unique.slice(i, i + LOAD_BATCH)
      if (options.dryRun) {
        const documents = await this.sources[sourceType].loadMany(this.db, userId, batch)
        const existing = options.assumeEmptyIndex ? [] : await this.loadExisting(userId, sourceType, batch)
        addStats(total, planIndexChanges(userId, batch, documents, existing).stats)
        continue
      }
      if (!this.embedder) throw new Error('Knowledge indexing requires OPENAI_API_KEY')
      // Claim before loading: only a snapshot read under a current claim may be written.
      const claims = options.claims ?? await this.claimSources(userId, sourceType, batch)
      try {
        const documents = await this.sources[sourceType].loadMany(this.db, userId, batch)
        const existing = await this.loadExisting(userId, sourceType, batch)
        const plan = planIndexChanges(userId, batch, documents, existing)
        addStats(total, plan.stats)
        total.staleSkipped += await this.apply(userId, sourceType, batch, plan, claims)
      } catch (error) {
        // Our own claims: release them so the entries drain normally later.
        if (!options.claims) await this.releaseClaims([...claims.values()], errorMessage(error))
        throw error
      }
    }
    return total
  }

  private async claimSources(userId: string, sourceType: KnowledgeSourceType, sourceIds: string[]): Promise<Map<string, string>> {
    const { data, error } = await this.db.rpc('knowledge_claim_sources', {
      p_user_id: userId,
      p_source_type: sourceType,
      p_source_ids: sourceIds,
    })
    if (error) throw new Error(error.message)
    return new Map(((data ?? []) as Array<{ source_id: string; claim_token: string }>).map((row) => [row.source_id, row.claim_token]))
  }

  /** Writes the plan source by source under each source's claim; returns how many were refused as stale. */
  private async apply(
    userId: string,
    sourceType: KnowledgeSourceType,
    sourceIds: string[],
    plan: IndexPlan,
    claims: Map<string, string>,
  ): Promise<number> {
    const vectors = plan.embed.length ? await this.embedder!.embed(plan.embed.map((row) => row.content)) : []
    const changes = new Map<string, ApplyChunk[]>()
    const add = (row: KnowledgeChunkRow, embedding: number[] | null) => {
      const list = changes.get(row.source_id) ?? []
      list.push({
        chunk_index: row.chunk_index,
        content: row.content,
        content_hash: row.content_hash,
        metadata: row.metadata,
        occurred_at: row.occurred_at,
        embedding,
      })
      changes.set(row.source_id, list)
    }
    plan.embed.forEach((row, index) => add(row, vectors[index]))
    plan.metadataOnly.forEach((row) => add(row, null))
    const removed = new Set(plan.removeSources)

    let stale = 0
    const unchangedTokens: string[] = []
    const changed: string[] = []
    for (const sourceId of sourceIds) {
      const token = claims.get(sourceId)
      if (!token) {
        stale += 1
        continue
      }
      if (changes.has(sourceId) || plan.truncate.has(sourceId) || removed.has(sourceId)) changed.push(sourceId)
      else unchangedTokens.push(token)
    }

    await eachLimited(changed, APPLY_CONCURRENCY, async (sourceId) => {
      const { data, error } = await this.db.rpc('knowledge_apply_source', {
        p_user_id: userId,
        p_source_type: sourceType,
        p_source_id: sourceId,
        p_claim_token: claims.get(sourceId),
        p_chunk_count: plan.chunkCount.get(sourceId) ?? 0,
        p_chunks: changes.get(sourceId) ?? [],
      })
      if (error) throw new Error(error.message)
      if (data !== true) stale += 1
    })

    // Nothing to write: just finish the entries still holding our claim.
    for (let i = 0; i < unchangedTokens.length; i += LOAD_BATCH) {
      const { error } = await this.db
        .from(KNOWLEDGE_QUEUE_TABLE)
        .delete()
        .eq('user_id', userId)
        .eq('source_type', sourceType)
        .in('claim_token', unchangedTokens.slice(i, i + LOAD_BATCH))
      if (error) throw new Error(error.message)
    }
    return stale
  }

  /** Give claims back without touching anything else (entries stay queued). */
  private async releaseClaims(tokens: string[], lastError: string | null = null): Promise<void> {
    for (let i = 0; i < tokens.length; i += LOAD_BATCH) {
      await this.db
        .from(KNOWLEDGE_QUEUE_TABLE)
        .update({ claim_token: null, claimed_at: null, ...(lastError ? { last_error: lastError } : {}) })
        .in('claim_token', tokens.slice(i, i + LOAD_BATCH))
    }
  }

  /**
   * Remove chunks whose source is gone (backfill reconciliation). An indexed
   * source missing from `liveIds` is only a candidate: it is deleted only if
   * loading it confirms it no longer exists, so a truncated listing can never
   * delete a live source's chunks.
   */
  async removeOrphans(userId: string, sourceType: KnowledgeSourceType, liveIds: string[], options: IndexOptions = {}): Promise<number> {
    const live = new Set(liveIds)
    const indexed = await selectAll<{ source_id: string }>((from, to) => this.db
      .from(KNOWLEDGE_TABLE)
      .select('source_id')
      .eq('user_id', userId)
      .eq('source_type', sourceType)
      .eq('chunk_index', 0)
      .order('source_id')
      .range(from, to))
    const candidates = [...new Set(indexed.map((row) => row.source_id).filter((id) => !live.has(id)))]
    const orphans: string[] = []
    for (let i = 0; i < candidates.length; i += LOAD_BATCH) {
      const batch = candidates.slice(i, i + LOAD_BATCH)
      const documents = await this.sources[sourceType].loadMany(this.db, userId, batch)
      for (const id of batch) {
        const document = documents.get(id) ?? null
        if (!document || document.chunks.length === 0) orphans.push(id)
      }
    }
    if (options.dryRun || orphans.length === 0) return orphans.length
    // Re-index them under a claim: the reload there removes what is still gone
    // and leaves anything that reappeared meanwhile.
    await this.indexSources(userId, sourceType, orphans)
    return orphans.length
  }

  /**
   * Process sources the enqueue triggers marked dirty. Entries are claimed
   * atomically (another drain skips them while the lease lasts) and written
   * only while the claim is current, so a write that lands during indexing
   * voids the claim and is picked up next time instead of being overwritten.
   */
  async drainQueue(options: DrainOptions = {}): Promise<DrainResult> {
    const result: DrainResult = { processed: 0, failed: 0, remaining: false, stats: emptyStats() }
    if (!this.embedder) return result
    const maxSources = Math.max(1, options.maxSources ?? 50)
    const deadline = Date.now() + (options.budgetMs ?? Number.POSITIVE_INFINITY)

    const { data, error } = await this.db.rpc('knowledge_claim_queue', {
      p_user_id: options.userId ?? null,
      p_limit: maxSources,
      p_lease_seconds: CLAIM_LEASE_SECONDS,
    })
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as ClaimedRow[]
    result.remaining = rows.length >= maxSources

    const groups = new Map<string, ClaimedRow[]>()
    for (const row of rows) {
      const key = `${row.user_id}|${row.source_type}`
      groups.set(key, [...(groups.get(key) ?? []), row])
    }

    const pending = [...groups.values()]
    while (pending.length) {
      const group = pending.shift()!
      if (Date.now() > deadline) {
        result.remaining = true
        await this.releaseClaims([group, ...pending].flat().map((row) => row.claim_token))
        break
      }
      const { user_id: userId, source_type: sourceType } = group[0]
      if (!isKnowledgeSourceType(sourceType)) {
        await this.db.from(KNOWLEDGE_QUEUE_TABLE).delete().in('claim_token', group.map((row) => row.claim_token))
        continue
      }
      try {
        const claims = new Map(group.map((row) => [row.source_id, row.claim_token]))
        const stats = await this.indexSources(userId, sourceType, group.map((row) => row.source_id), { claims })
        addStats(result.stats, stats)
        result.processed += group.length - stats.staleSkipped
        if (stats.staleSkipped) result.remaining = true
      } catch (indexError) {
        result.failed += group.length
        await this.recordFailure(group, errorMessage(indexError))
      }
    }
    return result
  }

  /**
   * Count the attempt, schedule the retry with backoff and release the claim —
   * unless a newer write already re-enqueued the entry (then it is due now).
   */
  private async recordFailure(rows: ClaimedRow[], message: string): Promise<void> {
    for (const row of rows) {
      const attempts = row.attempts + 1
      await this.db
        .from(KNOWLEDGE_QUEUE_TABLE)
        .update({
          attempts,
          last_error: message,
          claim_token: null,
          claimed_at: null,
          next_attempt_at: new Date(Date.now() + retryDelayMs(attempts)).toISOString(),
        })
        .eq('claim_token', row.claim_token)
    }
  }

  /** Operator recovery: make every failed entry (of one owner, or all) due now. */
  async retryFailed(userId?: string): Promise<void> {
    let query = this.db
      .from(KNOWLEDGE_QUEUE_TABLE)
      .update({ next_attempt_at: new Date().toISOString() })
      .gt('attempts', 0)
    if (userId) query = query.eq('user_id', userId)
    const { error } = await query
    if (error) throw new Error(error.message)
  }

  /**
   * How many of the owner's sources the index does not reflect yet (cheap
   * head count): waiting, being indexed, or failed and backing off.
   */
  async pendingCount(userId: string): Promise<number> {
    const { count, error } = await this.db
      .from(KNOWLEDGE_QUEUE_TABLE)
      .select('source_id', { count: 'exact', head: true })
      .eq('user_id', userId)
    if (error) return 0
    return count ?? 0
  }
}
