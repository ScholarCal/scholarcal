import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { KNOWLEDGE_SOURCE_TYPES } from './types'

const root = path.resolve(__dirname, '../..')
const migrationName = '20261118130000_knowledge_chunks_vector_search.sql'
const migration = readFileSync(path.join(root, 'supabase/migrations', migrationName), 'utf8')
const collapse = (sql: string) => sql.replace(/\s+/g, ' ')
const sql = collapse(migration)
// Later knowledge migrations replace triggers/functions of the first one; the
// trigger contract is checked against the effective (last) definition.
const peopleMigrationName = '20261119100000_knowledge_meeting_people.sql'
// (SQL comments stripped: the branch assertions read statements only.)
const peopleSql = collapse(readFileSync(path.join(root, 'supabase/migrations', peopleMigrationName), 'utf8').replace(/--[^\n]*/g, ''))
// MTG-028: live lecture notes feed the meeting_summary document.
const liveInsightsMigrationName = '20261120150000_meeting_live_insights.sql'
const liveInsightsSql = collapse(readFileSync(path.join(root, 'supabase/migrations', liveInsightsMigrationName), 'utf8').replace(/--[^\n]*/g, ''))
const effectiveSql = `${sql} ${peopleSql} ${liveInsightsSql}`

function functionBody(name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  expect(start, name).toBeGreaterThanOrEqual(0)
  const end = sql.indexOf('$function$;', start)
  return sql.slice(start, end)
}

describe('knowledge index migration (KNW-001..005)', () => {
  it('TC-KNW-MIG-01: sorts after the previous forward migration and is additive/idempotent', () => {
    const files = readdirSync(path.join(root, 'supabase/migrations')).filter((name) => /^\d+_.+\.sql$/.test(name)).sort()
    expect(files.indexOf(migrationName)).toBeGreaterThan(files.indexOf('20261118120000_gate_idle_worker_cron_jobs.sql'))
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.knowledge_chunks')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.knowledge_index_queue')
    // No destructive statement at migration time (function bodies may delete index rows at run time).
    const statements = sql.replace(/AS \$function\$.*?\$function\$;/g, '')
    expect(statements).not.toMatch(/\bDROP TABLE\b|\bDROP COLUMN\b|\bTRUNCATE public\.|\bDELETE FROM\b|\bALTER TABLE public\.(?!knowledge_)/i)
    for (const match of sql.matchAll(/CREATE (UNIQUE )?INDEX (?!IF NOT EXISTS)/g)) throw new Error(`non-idempotent index: ${match[0]}`)
    for (const match of sql.matchAll(/CREATE TRIGGER (\w+)/g)) expect(sql).toContain(`DROP TRIGGER IF EXISTS ${match[1]}`)
    expect(sql).toContain('DROP POLICY IF EXISTS knowledge_chunks_owner_select')
  })

  it('TC-KNW-MIG-02: chunk table matches the indexer contract', () => {
    expect(sql).toContain('user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE')
    expect(sql).toContain('embedding vector(1536)')
    expect(sql).toContain('CONSTRAINT knowledge_chunks_source_chunk_key UNIQUE (user_id, source_type, source_id, chunk_index)')
    expect(sql).toContain(`CHECK (source_type IN (${KNOWLEDGE_SOURCE_TYPES.map((type) => `'${type}'`).join(', ')}))`)
    for (const column of ['content text NOT NULL', 'content_hash text NOT NULL', 'metadata jsonb NOT NULL', 'occurred_at timestamptz', 'embedded_at timestamptz']) {
      expect(sql).toContain(column)
    }
    // Hybrid search: stored tsvector + GIN, title included.
    expect(sql).toContain("content_tsv tsvector GENERATED ALWAYS AS ( to_tsvector('english'::regconfig, coalesce(metadata ->> 'title', '') || ' ' || content) ) STORED")
    expect(sql).toContain('USING gin (content_tsv)')
    expect(sql).toContain('ON public.knowledge_chunks (user_id, source_type)')
  })

  it('TC-KNW-MIG-03: HNSW cosine index when pgvector supports it, ivfflat otherwise', () => {
    expect(sql).toContain("SELECT extversion INTO v_version FROM pg_extension WHERE extname = 'vector'")
    expect(sql).toContain('>= ARRAY[0, 5, 0]')
    expect(sql).toContain('USING hnsw (embedding vector_cosine_ops)')
    expect(sql).toContain('USING ivfflat (embedding vector_cosine_ops)')
  })

  it('TC-KNW-MIG-04: owner-only reads under RLS; writes and the queue are service-role only', () => {
    expect(sql).toContain('ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY')
    expect(sql).toContain('FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))')
    expect(sql).not.toMatch(/CREATE POLICY [^;]* FOR (INSERT|UPDATE|DELETE|ALL)/)
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.knowledge_chunks FROM authenticated')
    expect(sql).toContain('REVOKE ALL ON TABLE public.knowledge_chunks FROM anon')
    expect(sql).toContain('ALTER TABLE public.knowledge_index_queue ENABLE ROW LEVEL SECURITY')
    expect(sql).toContain('REVOKE ALL ON TABLE public.knowledge_index_queue FROM anon, authenticated')
    // No FK on the queue: account deletion cascades fire the enqueue triggers.
    const queue = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS public.knowledge_index_queue'), sql.indexOf('CREATE INDEX IF NOT EXISTS knowledge_index_queue_enqueued_idx'))
    expect(queue).not.toContain('REFERENCES')
  })

  it('TC-KNW-MIG-05: search RPCs filter by the explicit owner and are executable by service_role only', () => {
    const search = functionBody('search_knowledge_chunks')
    const related = functionBody('match_related_knowledge')
    for (const body of [search, related]) {
      expect(body).toContain('SECURITY INVOKER')
      expect(body).toContain('SET search_path = public, extensions, pg_temp')
    }
    // Every scan of the chunk table is owner-filtered.
    expect(search.match(/FROM public\.knowledge_chunks c/g)?.length).toBe(2)
    expect(search.match(/c\.user_id = match_user_id/g)?.length).toBe(3)
    expect(related).toContain('a.user_id = match_user_id')
    expect(related).toContain('c.user_id = match_user_id')
    expect(related).toContain('NOT (c.source_type = anchor_source_type AND c.source_id = anchor_source_id)')
    for (const signature of [
      'public.search_knowledge_chunks(uuid, vector, text, integer, text[], timestamptz, timestamptz, double precision, double precision, integer)',
      'public.match_related_knowledge(uuid, text, text, integer, text[], double precision)',
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated`)
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role`)
    }
  })

  it('TC-KNW-MIG-06: hybrid search blends cosine similarity with normalized keyword rank', () => {
    const search = functionBody('search_knowledge_chunks')
    expect(search).toContain("websearch_to_tsquery('english'::regconfig, query_text)")
    // Natural-language questions match on any term; quotes/-exclusions keep AND.
    expect(search).toContain("replace(websearch_to_tsquery('english'::regconfig, query_text)::text, ' & ', ' | ')::tsquery")
    expect(search).toContain(`WHEN query_text ~ '"' OR query_text ~ '(^|\\s)-\\S' THEN websearch_to_tsquery`)
    expect(search).toContain('ORDER BY c.embedding <=> query_embedding')
    expect(search).toContain('c.content_tsv @@ p.tsq')
    expect(search).toContain('n.w * n.sim + (1 - n.w) * n.kw_norm')
    expect(search).toContain('WHERE n.kw > 0 OR (n.sim IS NOT NULL AND n.sim >= coalesce(min_similarity, 0.2))')
    expect(search).toContain('LEAST(GREATEST(coalesce(match_count, 10), 1), 50)')
    // Diversity: at most max_per_source chunks per source, applied in SQL
    // before the limit (in each candidate pool and in the final ranking), so
    // one long transcript cannot crowd every other source out of the page.
    expect(search).toContain('LEAST(GREATEST(coalesce(max_per_source, 2), 1), 50) AS per')
    expect(search.match(/row_number\(\) OVER \(PARTITION BY \w+\.source_type, \w+\.source_id/g)?.length).toBe(3)
    expect(search).toContain('WHERE capped.rn <= (SELECT p.per FROM params p)')
    expect(search).toContain("SET hnsw.iterative_scan = 'relaxed_order'")
  })

  it('TC-KNW-MIG-07: enqueue triggers cover every source, are guarded, and cannot fail the user write', () => {
    for (const table of ['notes', 'user_events', 'meeting_summaries', 'meeting_sessions', 'meeting_transcript_segments', 'sent_emails', 'inbox_messages']) {
      expect(sql).toContain(`IF to_regclass('public.${table}') IS NOT NULL THEN`)
      expect(sql).toMatch(new RegExp(`CREATE TRIGGER \\w+ AFTER [A-Z ]+ ON public\\.${table}`))
    }
    expect(sql).toContain("WHEN 'user_events' THEN PERFORM public.knowledge_enqueue_source(r.user_id, 'calendar_event', r.id::text)")
    expect(sql).toContain("'sent:' || r.id::text")
    expect(sql).toContain("'inbox:' || r.id::text")
    // Transcript segments: per statement with transition tables, deduped per meeting.
    expect(sql).toContain('REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT')
    expect(sql).toContain('REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT')
    expect(sql).toContain('FROM (SELECT DISTINCT changed_rows.user_id, changed_rows.meeting_id FROM changed_rows) AS changed')
    // Unchanged updates (e.g. provider re-sync) do not enqueue.
    expect(sql).toContain('OR OLD.status IS DISTINCT FROM NEW.status)')
    expect(sql).toContain('OLD.plain_text IS DISTINCT FROM NEW.plain_text')
    expect(sql.match(/EXCEPTION WHEN OTHERS THEN RAISE WARNING/g)?.length).toBe(3)
    expect(sql).toContain('ON CONFLICT (user_id, source_type, source_id) DO UPDATE SET enqueued_at = EXCLUDED.enqueued_at, attempts = 0, last_error = NULL')
    expect(sql).not.toMatch(/cron\.schedule|pg_net|net\.http/)
  })

  it('TC-KNW-MIG-08: every column a source adapter reads re-enqueues on UPDATE (contract with sources.ts)', () => {
    const adapters = readFileSync(path.join(root, 'lib/knowledge/sources.ts'), 'utf8')
    // Columns each adapter reads per table: the select list plus filter columns.
    const read = new Map<string, Set<string>>()
    const segments = adapters.split(/\.from\('/).slice(1)
    for (const segment of segments) {
      const table = segment.slice(0, segment.indexOf("'"))
      const chain = segment.slice(0, segment.search(/\n\s*\n|if \(error\)|\)\)\n|\n\s*for \(/) + 1 || undefined)
      const columns = read.get(table) ?? new Set<string>()
      const select = chain.match(/\.select\('([^']+)'/)
      for (const column of select?.[1].split(',') ?? []) columns.add(column.trim())
      for (const match of chain.matchAll(/\.(?:eq|is|not|in)\('(\w+)'/g)) columns.add(match[1])
      read.set(table, columns)
    }
    expect([...read.keys()].sort()).toEqual(expect.arrayContaining([
      'inbox_messages', 'meeting_action_items', 'meeting_live_insights', 'meeting_sessions', 'meeting_summaries', 'meeting_transcript_segments', 'notes', 'sent_emails', 'user_events',
    ]))
    for (const [table, columns] of read) {
      // Segment UPDATEs enqueue per statement for any column change.
      if (table === 'meeting_transcript_segments') {
        expect(sql).toContain(`AFTER UPDATE ON public.${table} REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT`)
        continue
      }
      // Live lecture notes (MTG-028) re-index the meeting_summary document on
      // any insert, update or delete, per statement.
      if (table === 'meeting_live_insights') {
        for (const [op, ref] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']]) {
          expect(liveInsightsSql).toContain(`AFTER ${op} ON public.${table} REFERENCING ${ref} TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION public.knowledge_enqueue_live_insight_changes()`)
        }
        expect(liveInsightsSql).toMatch(/SELECT changed\.user_id, 'meeting_summary', changed\.meeting_id::text/)
        continue
      }
      const definitions = [...effectiveSql.matchAll(new RegExp(`CREATE TRIGGER knowledge_enqueue_${table}_update AFTER UPDATE ON public\\.${table} FOR EACH ROW WHEN \\((.*?)\\) EXECUTE FUNCTION`, 'g'))]
      const trigger = definitions[definitions.length - 1] ?? null
      expect(trigger, `${table} needs an UPDATE trigger`).not.toBeNull()
      const missing = [...columns].filter((column) => column !== 'id' && !trigger![1].includes(`OLD.${column} IS DISTINCT FROM NEW.${column}`))
      expect(missing, `${table} UPDATE trigger misses indexed columns`).toEqual([])
    }
    // Calendar access is part of what CalendarEventSource reads.
    expect([...read.keys()]).toEqual(expect.arrayContaining(['shared_calendars', 'shared_calendar_members']))
    // A meeting note's indexed text depends on its meeting summary.
    const rowChange = functionBody('knowledge_enqueue_row_change')
    expect(rowChange).toMatch(/WHEN 'meeting_summaries' THEN .*'note'/)
    // Ownership/key changes also enqueue the OLD row so its chunks are removed.
    expect(rowChange).toContain("EXIT WHEN TG_OP <> 'UPDATE'; r := OLD;")
  })

  it('TC-KNW-MIG-10: index writes are compare-and-set on a queue claim that every enqueue voids', () => {
    // Every enqueue path (row triggers, transcript statements) voids a claim.
    expect(sql.match(/DO UPDATE SET enqueued_at = EXCLUDED\.enqueued_at, attempts = 0, last_error = NULL, claim_token = NULL, claimed_at = NULL, next_attempt_at = EXCLUDED\.next_attempt_at/g)?.length).toBe(2)
    const apply = functionBody('knowledge_apply_source')
    expect(apply).toContain('AND q.claim_token = p_claim_token FOR UPDATE; IF NOT FOUND THEN RETURN false;')
    // Replace = truncate past the new count + upsert, then finish the entry, in one function call.
    expect(apply).toContain('AND c.chunk_index >= GREATEST(coalesce(p_chunk_count, 0), 0)')
    expect(apply).toContain('WHEN c.content_hash = EXCLUDED.content_hash THEN c.embedding END')
    expect(apply).toMatch(/DELETE FROM public\.knowledge_index_queue q WHERE .* AND q\.claim_token = p_claim_token; RETURN true;/)
    const claim = functionBody('knowledge_claim_queue')
    expect(claim).toContain('FOR UPDATE SKIP LOCKED')
    // Failures back off but are never capped out of the queue.
    expect(claim).toContain('AND q.next_attempt_at <= clock_timestamp()')
    expect(claim).not.toContain('attempts <')
    expect(claim).toContain('SET claim_token = gen_random_uuid(), claimed_at = clock_timestamp()')
    for (const signature of [
      'public.knowledge_claim_queue(uuid, integer, integer)',
      'public.knowledge_claim_sources(uuid, text, text[])',
      'public.knowledge_apply_source(uuid, text, text, uuid, integer, jsonb)',
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated`)
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role`)
    }
  })

  it('TC-KNW-MIG-09: shared-calendar events are filtered by current access at query time and re-indexed on access changes', () => {
    const visible = functionBody('knowledge_source_visible')
    // Same rule as lib/sharedCalendars/access.ts: personal event of the owner,
    // or a shared calendar the owner owns or is an accepted member of.
    expect(visible).toContain('e.user_id = p_user_id')
    expect(visible).toContain('sc.owner_id = p_user_id')
    expect(visible).toContain('m.user_id = p_user_id AND m.accepted_at IS NOT NULL')
    const search = functionBody('search_knowledge_chunks')
    const related = functionBody('match_related_knowledge')
    expect(search.match(/public\.knowledge_source_visible\(match_user_id, c\.source_type, c\.source_id\)/g)?.length).toBe(2)
    expect(related).toContain('public.knowledge_source_visible(match_user_id, a.source_type, a.source_id)')
    expect(related).toContain('public.knowledge_source_visible(match_user_id, c.source_type, c.source_id)')
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.knowledge_source_visible(uuid, text, text) FROM PUBLIC, anon, authenticated')
    for (const trigger of ['knowledge_enqueue_shared_calendar_members_insert', 'knowledge_enqueue_shared_calendar_members_update', 'knowledge_enqueue_shared_calendars_update', 'knowledge_enqueue_shared_calendars_delete']) {
      expect(sql).toContain(`CREATE TRIGGER ${trigger}`)
    }
    expect(functionBody('knowledge_enqueue_calendar_access_change')).toContain('WHERE e.user_id = r.user_id AND e.shared_calendar_id = r.calendar_id')
  })

  it('TC-KNW-MIG-11: meeting people (KNW-006) re-index meetings on action-item, participant and summary changes', () => {
    const files = readdirSync(path.join(root, 'supabase/migrations')).filter((name) => /^\d+_.+\.sql$/.test(name)).sort()
    expect(files.indexOf(peopleMigrationName)).toBeGreaterThan(files.indexOf(migrationName))
    expect(peopleMigrationName > '20261119090000').toBe(true)
    // Additive: no table/column drops, no RPC signature changes, guarded triggers.
    const statements = peopleSql.replace(/AS \$function\$.*?\$function\$;/g, '')
    expect(statements).not.toMatch(/\bDROP TABLE\b|\bDROP COLUMN\b|\bDROP FUNCTION\b|\bDELETE FROM\b|\bTRUNCATE\b/i)
    expect(peopleSql).not.toMatch(/search_knowledge_chunks|match_related_knowledge/)
    for (const match of peopleSql.matchAll(/CREATE TRIGGER (\w+)/g)) expect(peopleSql).toContain(`DROP TRIGGER IF EXISTS ${match[1]}`)
    expect(peopleSql).toContain("IF to_regclass('public.meeting_action_items') IS NOT NULL THEN")
    // The replaced trigger function keeps every branch of the original.
    const start = peopleSql.indexOf('CREATE OR REPLACE FUNCTION public.knowledge_enqueue_row_change(')
    const body = peopleSql.slice(start, peopleSql.indexOf('$function$;', start))
    for (const table of ['notes', 'user_events', 'meeting_summaries', 'meeting_sessions', 'sent_emails', 'inbox_messages', 'meeting_action_items']) {
      expect(body).toContain(`WHEN '${table}' THEN`)
    }
    expect(body).toMatch(/WHEN 'meeting_summaries' THEN .*'meeting_transcript'.*'note'/)
    expect(body).toMatch(/WHEN 'meeting_action_items' THEN PERFORM public\.knowledge_enqueue_source\(r\.user_id, 'meeting_summary', r\.meeting_id::text\); PERFORM public\.knowledge_enqueue_source\(r\.user_id, 'meeting_transcript', r\.meeting_id::text\)/)
    expect(body).toContain("EXIT WHEN TG_OP <> 'UPDATE'; r := OLD;")
    expect(body).toContain('EXCEPTION WHEN OTHERS THEN RAISE WARNING')
    expect(peopleSql).toContain('OR OLD.participants IS DISTINCT FROM NEW.participants')
    expect(peopleSql).toContain('CREATE TRIGGER knowledge_enqueue_meeting_action_items_insert AFTER INSERT OR DELETE ON public.meeting_action_items')
  })
})
