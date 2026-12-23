/**
 * RAG / Vector Memory — embedding, storage, and retrieval for AI agent context.
 * Uses OpenAI text-embedding-3-small (1536 dims) + pgvector cosine similarity.
 */

import { assertAiAllowed } from '@/lib/privacy/aiConsent'
import type { SupabaseClient } from '@supabase/supabase-js'

// ---------- Types ----------

export type MemoryCategory =
  | 'preference'
  | 'study_pattern'
  | 'schedule_habit'
  | 'conversation_insight'
  | 'contact_context'

export type MemoryRecord = {
  id: string
  content: string
  category: MemoryCategory
  metadata: Record<string, unknown>
  source: string
  created_at: string
  similarity?: number
}

export type QueryOptions = {
  topK?: number
  categories?: MemoryCategory[]
  minSimilarity?: number
}

// ---------- Embedding ----------

/** Generate embedding via OpenAI text-embedding-3-small. */
export async function generateEmbedding(text: string): Promise<number[]> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY not configured')

  const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'

  const res = await fetch(`${baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'text-embedding-3-small',
      input: text.slice(0, 8000), // Truncate to stay within token limits
    }),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(`Embedding API error ${res.status}: ${err}`)
  }

  const json = await res.json()
  return json.data[0].embedding
}

// ---------- Storage ----------

const MEMORY_DEDUPE_CONFLICT_TARGET = 'user_id,category,content_hash'

async function persistMemory(
  supabase: SupabaseClient,
  payload: Record<string, unknown>,
): Promise<{ id: string } | null> {
  const table = (supabase as any).from('user_memory')
  const { data, error } = await table
    .upsert(payload, {
      onConflict: MEMORY_DEDUPE_CONFLICT_TARGET,
      ignoreDuplicates: false,
    })
    .select('id')
    .single()

  if (!error && data?.id) return { id: data.id }

  // Compatibility while the dedupe migration is rolling out. Do not hide
  // unrelated storage failures behind a second write attempt.
  if (!['42P10', '42703', 'PGRST204'].includes(String(error?.code ?? ''))) return null
  const legacy = await table.insert(payload).select('id').single()
  return legacy.error || !legacy.data?.id ? null : { id: legacy.data.id }
}

/** Store a memory with its embedding. */
export async function storeMemory(
  supabase: SupabaseClient,
  userId: string,
  content: string,
  category: MemoryCategory,
  metadata: Record<string, unknown> = {},
  source: string = 'assistant',
): Promise<{ id: string } | null> {
  let embedding: number[]
  try {
    await assertAiAllowed(userId)
    embedding = await generateEmbedding(content)
  } catch {
    // Fallback: store without embedding (still searchable by category)
    return persistMemory(supabase, { user_id: userId, content, category, metadata, source })
  }

  return persistMemory(supabase, {
      user_id: userId,
      content,
      embedding: JSON.stringify(embedding),
      category,
      metadata,
      source,
  })
}

// ---------- Retrieval ----------

/** Query memories by semantic similarity. */
export async function queryMemory(
  supabase: SupabaseClient,
  userId: string,
  query: string,
  options: QueryOptions = {},
): Promise<MemoryRecord[]> {
  const { topK = 5, categories, minSimilarity = 0.3 } = options

  let embedding: number[]
  try {
    await assertAiAllowed(userId)
    embedding = await generateEmbedding(query)
  } catch {
    // Fallback: return recent memories by category if embedding fails
    return fallbackQuery(supabase, userId, topK, categories)
  }

  // Use Supabase RPC for cosine similarity search
  // This requires a function — fall back to manual if not available
  const { data, error } = await supabase.rpc('match_user_memory', {
    query_embedding: JSON.stringify(embedding),
    match_user_id: userId,
    match_threshold: minSimilarity,
    match_count: topK,
    filter_categories: categories ?? null,
  })

  if (error) {
    // RPC not available — use fallback
    return fallbackQuery(supabase, userId, topK, categories)
  }

  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.id as string,
    content: row.content as string,
    category: row.category as MemoryCategory,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    source: (row.source ?? 'assistant') as string,
    created_at: row.created_at as string,
    similarity: row.similarity as number,
  }))
}

/** Fallback: recent memories without semantic ranking. */
async function fallbackQuery(
  supabase: SupabaseClient,
  userId: string,
  limit: number,
  categories?: MemoryCategory[],
): Promise<MemoryRecord[]> {
  let query = supabase
    .from('user_memory')
    .select('id, content, category, metadata, source, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (categories && categories.length > 0) {
    query = query.in('category', categories)
  }

  const { data } = await query
  return (data ?? []) as MemoryRecord[]
}

// ---------- Insight Extraction ----------

/** Extract memorable insights from conversation messages (heuristic, no LLM). */
export function extractMemorableInsights(
  messages: Array<{ role: string; content: string }>,
): Array<{ content: string; category: MemoryCategory }> {
  const insights: Array<{ content: string; category: MemoryCategory }> = []

  for (const msg of messages) {
    if (msg.role !== 'user') continue
    const text = msg.content.toLowerCase()

    // Preference detection
    if (
      text.includes('i prefer') ||
      text.includes('i like') ||
      text.includes('i always') ||
      text.includes("i don't like") ||
      text.includes('i never')
    ) {
      insights.push({ content: msg.content, category: 'preference' })
    }

    // Schedule habit detection
    if (
      text.includes('i usually') ||
      text.includes('every morning') ||
      text.includes('every evening') ||
      text.includes('on mondays') ||
      text.includes('on weekends') ||
      text.match(/i (?:study|work|exercise) (?:at|from|until|in the)/)
    ) {
      insights.push({ content: msg.content, category: 'schedule_habit' })
    }

    // Study pattern detection
    if (
      text.includes('study') ||
      text.includes('exam') ||
      text.includes('homework') ||
      text.includes('class') ||
      text.includes('assignment') ||
      text.includes('quiz')
    ) {
      insights.push({ content: msg.content, category: 'study_pattern' })
    }
  }

  // Deduplicate by content
  const seen = new Set<string>()
  return insights.filter((i) => {
    if (seen.has(i.content)) return false
    seen.add(i.content)
    return true
  })
}
