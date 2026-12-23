import { after } from 'next/server'
import { isAiAllowed } from '@/lib/privacy/aiConsent'
import { createAdminClient } from '@/lib/supabase/admin'
import { createEmbeddingProvider } from './embeddings'
import { KnowledgeIndexer } from './indexer'

/**
 * Write-path hook for the knowledge index (KNW-004).
 *
 * The source tables' triggers already enqueue every change, whoever wrote it.
 * This only *drains* the owner's queue, after the response has been sent
 * (`after()`), at points where fresh results are worth an embedding call —
 * meeting processing finishing. It never polls, never throws, and is a no-op
 * without OPENAI_API_KEY.
 *
 * The queue and the index are service-role only, so the drain always runs on
 * the server-only admin client, scoped to the verified `userId` the caller
 * passes — never on the caller's (cookie/bearer, RLS-bound) request client.
 */
export function refreshKnowledgeIndexInBackground({
  userId,
  maxSources = 25,
}: {
  userId: string
  maxSources?: number
}): void {
  const embedder = createEmbeddingProvider()
  if (!embedder || !userId) return
  const run = async () => {
    try {
      // SEC-018: indexing sends the text of notes, events and mail for embedding.
      if (!(await isAiAllowed(userId))) return
      const db = createAdminClient()
      await new KnowledgeIndexer(db, embedder).drainQueue({ userId, maxSources })
    } catch (error) {
      console.warn('[knowledge] background index refresh failed', {
        userId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  try {
    after(run)
  } catch {
    // Outside a request scope (scripts, workers, tests): run detached.
    void run()
  }
}
