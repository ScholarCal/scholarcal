/**
 * Backfill the knowledge index (KNW-005) from what is already stored:
 * meeting summaries + transcripts, notes, calendar events, sent mail and the
 * synced inbox. New writes after the migration are enqueued by triggers; this
 * covers everything that existed before it.
 *
 * Usage (from the repo root; tsx resolves the `@/` alias):
 *
 *   npx tsx --env-file=<env> scripts/backfillKnowledge.ts --all --dry-run
 *   npx tsx --env-file=<env> scripts/backfillKnowledge.ts --all
 *   npx tsx --env-file=<env> scripts/backfillKnowledge.ts --user <uuid> [--types note,email]
 *   npx tsx --env-file=<env> scripts/backfillKnowledge.ts --all --state <file>   # resumable
 *   npx tsx --env-file=<env> scripts/backfillKnowledge.ts --all --retry-failed   # retry failed queue entries now
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, and OPENAI_API_KEY
 * (+ optional OPENAI_BASE_URL) unless --dry-run.
 *
 * Idempotent: chunks are keyed per source and carry a content hash, so a
 * re-run embeds only what changed and an interrupted run resumes cheaply.
 * With --state, finished (user, source type) pairs are recorded and skipped.
 * Chunks whose source no longer exists are deleted (counted in --dry-run).
 * Writes claim each source in knowledge_index_queue first and are refused if
 * the source changes mid-run (it stays queued for the next drain), so running
 * this next to live traffic never restores stale content.
 *
 * Prints counts and estimated tokens only — never content.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createAdminClient } from '@/lib/supabase/admin'
import { createEmbeddingProvider } from '@/lib/knowledge/embeddings'
import { addStats, emptyStats, KNOWLEDGE_TABLE, KnowledgeIndexer, type IndexStats } from '@/lib/knowledge/indexer'
import { createDefaultSourceRegistry } from '@/lib/knowledge/sources'
import { isKnowledgeSourceType, KNOWLEDGE_SOURCE_TYPES, type KnowledgeSourceType } from '@/lib/knowledge/types'

/** text-embedding-3-small list price, USD per 1M input tokens. */
const USD_PER_MILLION_TOKENS = 0.02
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Args = {
  users: string[]
  all: boolean
  dryRun: boolean
  types: KnowledgeSourceType[]
  statePath: string | null
  batch: number
  retryFailed: boolean
}

function parseArgs(argv: string[]): Args {
  const value = (flag: string) => {
    const index = argv.indexOf(flag)
    return index >= 0 ? argv[index + 1] ?? null : null
  }
  const users = argv.flatMap((arg, index) => (arg === '--user' && argv[index + 1] ? [argv[index + 1]] : []))
  const typesArg = value('--types')
  const types = typesArg ? typesArg.split(',').map((type) => type.trim()) : [...KNOWLEDGE_SOURCE_TYPES]
  const invalid = types.filter((type) => !isKnowledgeSourceType(type))
  if (invalid.length) throw new Error(`Unknown --types: ${invalid.join(', ')}`)
  const bad = users.filter((user) => !UUID_RE.test(user))
  if (bad.length) throw new Error(`--user must be a uuid: ${bad.join(', ')}`)
  const all = argv.includes('--all')
  if (!all && users.length === 0) throw new Error('Pass --all or --user <uuid>')
  const batch = Number(value('--batch') ?? 100)
  return {
    users,
    all,
    dryRun: argv.includes('--dry-run'),
    types: types as KnowledgeSourceType[],
    statePath: value('--state'),
    batch: Number.isInteger(batch) && batch > 0 && batch <= 500 ? batch : 100,
    retryFailed: argv.includes('--retry-failed'),
  }
}

async function listAllUserIds(db: ReturnType<typeof createAdminClient>): Promise<string[]> {
  const ids: string[] = []
  for (let page = 1; ; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error(`listUsers: ${error.message}`)
    ids.push(...data.users.map((user) => user.id))
    if (data.users.length < 1000) return ids
  }
}

function loadState(path: string | null): Set<string> {
  if (!path || !existsSync(path)) return new Set()
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { done?: string[] }
  return new Set(parsed.done ?? [])
}

function saveState(path: string | null, done: Set<string>) {
  if (!path) return
  writeFileSync(path, JSON.stringify({ done: [...done].sort(), updated_at: new Date().toISOString() }, null, 2))
}

function format(stats: IndexStats, orphans: number) {
  return `sources=${stats.sources} chunks=${stats.chunks} tokens~${stats.tokens} `
    + `to_embed=${stats.embeddedChunks} (~${stats.embeddedTokens} tokens) unchanged=${stats.skippedUnchanged} `
    + `metadata_only=${stats.metadataUpdates} deleted_chunks=${stats.deletedChunks} orphan_sources=${orphans}`
    + (stats.staleSkipped ? ` changed_during_run=${stats.staleSkipped} (left queued)` : '')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const db = createAdminClient()
  const embedder = createEmbeddingProvider()
  if (!args.dryRun && !embedder) throw new Error('OPENAI_API_KEY is required (or pass --dry-run)')

  const probe = await (db as any).from(KNOWLEDGE_TABLE).select('id', { head: true, count: 'exact' }).limit(1)
  const indexMissing = Boolean(probe.error)
  if (indexMissing && !args.dryRun) {
    throw new Error(`${KNOWLEDGE_TABLE} is not readable (${probe.error.message}); apply the migration first`)
  }
  if (indexMissing) console.log(`[dry-run] ${KNOWLEDGE_TABLE} not found — estimating as if the index were empty`)

  const sources = createDefaultSourceRegistry()
  const indexer = new KnowledgeIndexer(db as any, embedder, sources)

  // Operator recovery for entries that failed (e.g. during an embedding
  // outage) and are backing off: make them due now and drain them.
  if (args.retryFailed) {
    if (args.dryRun) throw new Error('--retry-failed cannot be combined with --dry-run')
    const scopes: Array<string | undefined> = args.all ? [undefined] : args.users
    let processed = 0
    let failed = 0
    for (const userId of scopes) {
      await indexer.retryFailed(userId)
      for (;;) {
        const drained = await indexer.drainQueue({ userId, maxSources: 100 })
        processed += drained.processed
        failed += drained.failed
        if (!drained.remaining || drained.processed === 0) break
      }
    }
    console.log(`retry-failed: processed=${processed} failed_again=${failed}`)
    if (failed) process.exitCode = 1
    return
  }
  const users = args.all ? await listAllUserIds(db) : args.users
  const done = loadState(args.statePath)
  const totals = emptyStats()
  const perType = new Map<KnowledgeSourceType, IndexStats>()
  let orphanTotal = 0
  let failures = 0
  console.log(`${args.dryRun ? '[dry-run] ' : ''}users=${users.length} types=${args.types.join(',')}`)

  for (const [position, userId] of users.entries()) {
    for (const type of args.types) {
      const key = `${userId}|${type}`
      if (done.has(key)) continue
      try {
        const ids = await sources[type].listSourceIds(db as any, userId)
        const stats = emptyStats()
        for (let i = 0; i < ids.length; i += args.batch) {
          addStats(stats, await indexer.indexSources(userId, type, ids.slice(i, i + args.batch), {
            dryRun: args.dryRun,
            assumeEmptyIndex: indexMissing,
          }))
        }
        const orphans = indexMissing ? 0 : await indexer.removeOrphans(userId, type, ids, { dryRun: args.dryRun })
        orphanTotal += orphans
        addStats(totals, stats)
        addStats(perType.get(type) ?? perType.set(type, emptyStats()).get(type)!, stats)
        if (ids.length || orphans) console.log(`[${position + 1}/${users.length}] ${userId} ${type}: ${format(stats, orphans)}`)
        if (!args.dryRun) {
          done.add(key)
          saveState(args.statePath, done)
        }
      } catch (error) {
        failures += 1
        console.error(`[${position + 1}/${users.length}] ${userId} ${type}: FAILED ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  console.log('\nPer source type:')
  for (const [type, stats] of perType) console.log(`  ${type}: ${format(stats, 0)}`)
  const usd = (totals.embeddedTokens / 1_000_000) * USD_PER_MILLION_TOKENS
  console.log(`\nTOTAL: ${format(totals, orphanTotal)}`)
  console.log(`Estimated embedding cost: $${usd.toFixed(4)} (${KNOWLEDGE_SOURCE_TYPES.length} source types, text-embedding-3-small)`)
  if (failures) {
    console.error(`${failures} (user, type) pair(s) failed; re-run to retry${args.statePath ? ' (finished pairs are skipped via --state)' : ''}`)
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
