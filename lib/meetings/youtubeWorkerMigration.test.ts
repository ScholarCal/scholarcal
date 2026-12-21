import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const queueSql = readFileSync(
  new URL('../../supabase/migrations_archive/20260720193000_youtube_worker_queue.sql', import.meta.url),
  'utf8',
)
const repairSql = readFileSync(
  new URL('../../supabase/migrations_archive/20260720201000_repair_empty_stopped_meetings.sql', import.meta.url),
  'utf8',
)

describe('YouTube worker queue migration', () => {
  it('claims with row locks and a lease, and exposes RPCs only to service_role', () => {
    expect(queueSql).toMatch(/FOR UPDATE OF i SKIP LOCKED/i)
    expect(queueSql).toMatch(/lease_expires_at\s*=\s*now\(\)\s*\+/i)
    expect(queueSql).toMatch(/SECURITY DEFINER/i)
    expect(queueSql).toMatch(/REVOKE ALL ON FUNCTION public\.claim_youtube_summary_item[\s\S]*FROM PUBLIC, anon, authenticated/i)
    expect(queueSql).toMatch(/GRANT EXECUTE ON FUNCTION public\.claim_youtube_summary_item[\s\S]*TO service_role/i)
  })

  it('deduplicates explicit single-video actions per user', () => {
    expect(queueSql).toMatch(/UNIQUE INDEX IF NOT EXISTS idx_youtube_summary_jobs_user_action/i)
    expect(queueSql).toMatch(/\(user_id, action_id\)/i)
    expect(queueSql).toMatch(/WHERE action_id IS NOT NULL/i)
  })
})

describe('empty meeting repair migration', () => {
  it('repairs only old, stopped manual sessions with no transcript rows', () => {
    expect(repairSql).toMatch(/meeting\.source\s*=\s*'manual'/i)
    expect(repairSql).toMatch(/meeting\.stopped_at IS NOT NULL/i)
    expect(repairSql).toMatch(/interval '30 minutes'/i)
    expect(repairSql).toMatch(/NOT EXISTS[\s\S]*meeting_transcript_segments/i)
    expect(repairSql).toMatch(/status\s*=\s*'failed'/i)
  })
})
