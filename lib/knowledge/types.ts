/**
 * Knowledge index: the owner's meetings, notes, calendar events and email as
 * embedded, keyword-searchable chunks (KNW-001..005, API-012..013 in
 * docs/spec/agent-planning-integrations.md).
 */

export const KNOWLEDGE_SOURCE_TYPES = [
  'meeting_summary',
  'meeting_transcript',
  'note',
  'calendar_event',
  'email',
] as const

export type KnowledgeSourceType = (typeof KNOWLEDGE_SOURCE_TYPES)[number]

export function isKnowledgeSourceType(value: unknown): value is KnowledgeSourceType {
  return typeof value === 'string' && (KNOWLEDGE_SOURCE_TYPES as readonly string[]).includes(value)
}

/** One chunk of a source document, before hashing/embedding. */
export type KnowledgeChunkDraft = {
  content: string
  /** Merged over the document metadata for this chunk only. */
  metadata?: Record<string, unknown>
}

/** A source rendered into indexable chunks. `null` from a loader = gone. */
export type KnowledgeDocument = {
  sourceType: KnowledgeSourceType
  sourceId: string
  title: string
  occurredAt: string | null
  metadata: Record<string, unknown>
  chunks: KnowledgeChunkDraft[]
}

/** Row shape of public.knowledge_chunks as written by the indexer. */
export type KnowledgeChunkRow = {
  user_id: string
  source_type: KnowledgeSourceType
  source_id: string
  chunk_index: number
  content: string
  content_hash: string
  metadata: Record<string, unknown>
  occurred_at: string | null
}
