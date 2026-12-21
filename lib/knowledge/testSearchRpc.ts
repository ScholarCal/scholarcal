import type { FakeDb } from './testFakeDb'

/**
 * Test-only stand-in for the search_knowledge_chunks RPC that ranks like the
 * SQL does: keyword rank grows with term frequency over title + content
 * (ts_rank_cd-style, normalised by the best match), blended
 * 0.7 * similarity + 0.3 * keyword, at most max_per_source chunks per source,
 * then match_count. Similarity per source comes from the test.
 */

const STOPWORDS = new Set(['what', 'did', 'say', 'i', 'should', 'do', 'me', 'my', 'the', 'a', 'in', 'with', 'him', 'about'])

function terms(query: string): string[] {
  return (query.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => !STOPWORDS.has(word))
}

function occurrences(text: string, term: string): number {
  return (text.toLowerCase().match(new RegExp(`\\b${term}`, 'g')) ?? []).length
}

export function fakeSearchRpc(db: FakeDb, args: Record<string, any>, similarity: Record<string, number>) {
  const words = terms(String(args.query_text ?? ''))
  const types: string[] | null = args.filter_source_types ?? null
  const scored = db.rows('knowledge_chunks')
    .filter((row) => row.user_id === args.match_user_id && (!types || types.includes(row.source_type)))
    .filter((row) => (!args.filter_since || String(row.occurred_at) >= args.filter_since) && (!args.filter_until || String(row.occurred_at) < args.filter_until))
    .map((row) => {
      const text = `${row.metadata?.title ?? ''} ${row.content}`
      const hits = words.reduce((sum, word) => sum + occurrences(text, word), 0)
      return { row, kw: hits / (hits + 1), sim: similarity[row.source_id] ?? 0.1 }
    })
  const maxKw = Math.max(...scored.map((entry) => entry.kw), 0)
  const perSource = new Map<string, number>()
  return scored
    .map((entry) => ({ ...entry, score: 0.7 * entry.sim + 0.3 * (maxKw > 0 ? entry.kw / maxKw : 0) }))
    .filter((entry) => entry.kw > 0 || entry.sim >= 0.2)
    .sort((a, b) => b.score - a.score)
    .filter((entry) => {
      const key = `${entry.row.source_type}:${entry.row.source_id}`
      const count = perSource.get(key) ?? 0
      perSource.set(key, count + 1)
      return count < args.max_per_source
    })
    .slice(0, args.match_count)
    .map(({ row, kw, sim, score }) => ({ ...row, similarity: sim, keyword_rank: kw, score }) as Record<string, any>)
}

/** Route db.rpc('search_knowledge_chunks') through fakeSearchRpc, recording the call. */
export function installFakeSearchRpc(db: FakeDb, similarity: Record<string, number>): void {
  const rpc = db.rpc.bind(db)
  db.rpc = async (fn: string, args: Record<string, any>) => {
    if (fn !== 'search_knowledge_chunks') return rpc(fn, args)
    db.rpcCalls.push({ fn, args })
    return { data: fakeSearchRpc(db, args, similarity), error: null }
  }
}

export function transcriptSegments(userId: string, meetingId: string, lines: string[]) {
  return lines.map((text, index) => ({
    meeting_id: meetingId, user_id: userId, segment_index: index, started_at_ms: index * 15_000, ended_at_ms: index * 15_000 + 14_000,
    speaker_label: index % 2 ? 'Speaker 2' : 'Speaker 1', text,
  }))
}
