import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const FILE = '20261119150000_youtube_claim_attempt_cap.sql'
const migrationsDir = new URL('../../supabase/migrations/', import.meta.url)
const sql = readFileSync(new URL(FILE, migrationsDir), 'utf8')
const baseline = readFileSync(new URL('20261012083254_scholarcal_schema_baseline.sql', migrationsDir), 'utf8')
const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')

const SIGNATURE_LINE = /CREATE OR REPLACE FUNCTION public\.claim_youtube_summary_item\(p_lease_token uuid, p_lease_seconds integer DEFAULT 900\)\r?\n RETURNS TABLE\([^)]*\)/

describe('YouTube claim attempt-cap migration (MTG-017)', () => {
  it('TC-MTG-YTQ-01: sorts after every existing migration and keeps the RPC signature', () => {
    const versions = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).map((name) => name.slice(0, 14)).sort()
    expect(FILE.slice(0, 14) > '20261119140000').toBe(true)
    expect(versions.filter((version) => version === FILE.slice(0, 14))).toHaveLength(1)
    const current = sql.match(SIGNATURE_LINE)?.[0]
    const original = baseline.match(SIGNATURE_LINE)?.[0]
    expect(current).toBeTruthy()
    expect(current?.replace(/\r/g, '')).toBe(original?.replace(/\r/g, ''))
    expect(sql).toMatch(/SECURITY DEFINER/)
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.claim_youtube_summary_item[\s\S]*FROM PUBLIC, anon, authenticated/)
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_youtube_summary_item[\s\S]*TO service_role/)
  })

  it('TC-MTG-YTQ-02: fails items after 3 attempts and settles the job counters', () => {
    expect(sql).toMatch(/v_max_attempts CONSTANT integer := 3/)
    expect(sql).toMatch(/stale\.attempt_count >= v_max_attempts/)
    expect(sql).toMatch(/i\.attempt_count < v_max_attempts/)
    expect(sql).toMatch(/SET status = 'failed'/)
    expect(sql).toMatch(/processed_items = counts\.processed[\s\S]*failed_items = counts\.failed/)
    expect(sql).toMatch(/FOR UPDATE SKIP LOCKED/)
  })

  it('TC-MTG-YTQ-03: orders claims by explicit tier priority, not enum/text order', () => {
    expect(sql).toMatch(/WHEN j\.queue_tier::text IN \('dev', 'max', 'team_max'\) THEN 0/)
    expect(sql).toMatch(/WHEN j\.queue_tier::text IN \('pro', 'team_pro', 'team'\) THEN 1/)
    expect(sql).not.toMatch(/ORDER BY j\.queue_tier,/)
  })

  it('TC-MTG-YTQ-04: the behavioural SQL test runs in CI', () => {
    expect(ci).toContain('supabase/tests/youtube_claim_attempt_cap.sql')
  })
})
