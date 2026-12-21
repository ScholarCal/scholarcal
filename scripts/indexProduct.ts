import { createAdminClient } from '../lib/supabase/admin'
import { createEmbeddingProvider, toPgVector } from '../lib/knowledge/embeddings'
import { corpus, digest } from './productSources'

async function main() {
  const rows = corpus()
  const version = digest(JSON.stringify(rows))
  if (process.argv.includes('--dry-run')) {
    console.log({ version, chunks: rows.length })
    return
  }
  const provider = createEmbeddingProvider()
  if (!provider) throw Error('Missing embedding provider')
  const db: import('@supabase/supabase-js').SupabaseClient = createAdminClient()
  const { data, error } = await db
    .from('product_knowledge_chunks')
    .select('source_id,chunk_index,content_hash')
  if (error) throw error
  const key = (r: { source_id: string; chunk_index: number; content_hash: string }) =>
    [r.source_id, r.chunk_index, r.content_hash].join('|')
  const existing = new Set(data.map(key))
  const changed = rows.filter((r) => !existing.has(key(r)))
  if (!changed.length && existing.size === rows.length) return
  const vectors = await provider.embed(changed.map((r) => r.content))
  const delta = new Map(changed.map((r, i) => [key(r), toPgVector(vectors[i])]))
  const result = await db.rpc('publish_product', {
    p_version: version,
    p_rows: rows.map((r) =>
      delta.has(key(r))
        ? { ...r, embedding: delta.get(key(r)) }
        : { source_id: r.source_id, chunk_index: r.chunk_index, content_hash: r.content_hash },
    ),
  })
  if (result.error) throw result.error
  console.log({ version, updated: changed.length })
}
main().catch(() => {
  console.error('Product indexing failed')
  process.exitCode = 1
})
