import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { notificationEntityTypeSchema } from '@/lib/notifications/schema'

const migration = readFileSync(join(process.cwd(), 'supabase/migrations/20261120160000_study_flashcard_nudges.sql'), 'utf8')
const sql = migration.split(/\r?\n/).filter((line) => !line.trim().startsWith('--')).join('\n')
const baseline = readFileSync(join(process.cwd(), 'supabase/migrations/20261012083254_scholarcal_schema_baseline.sql'), 'utf8')

describe('study flashcard migration (STD-003/STD-004)', () => {
  it('TC-STD-MIG-01 keys reviews by (user_id, card_key), the onConflict the service upserts on', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.study_card_reviews[\s\S]*PRIMARY KEY \(user_id, card_key\)/)
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.study_nudge_preferences \(\s*user_id uuid PRIMARY KEY/)
  })

  it('TC-STD-MIG-02 enables owner-only RLS and ties review inserts to the owner\'s notes', () => {
    expect(sql).toContain('ALTER TABLE public.study_card_reviews ENABLE ROW LEVEL SECURITY')
    expect(sql).toContain('ALTER TABLE public.study_nudge_preferences ENABLE ROW LEVEL SECURITY')
    expect(sql).toMatch(/study_card_reviews_owner_insert[\s\S]*n\.user_id = auth\.uid\(\)/)
    expect(sql).not.toMatch(/TO anon/)
  })

  it('TC-STD-MIG-03 widens the queue entity_type check by exactly study_card, matching the zod enum', () => {
    const before = baseline.match(/notification_queue_entity_type_check" CHECK \(\(entity_type = ANY \(ARRAY\[([^\]]+)\]/)![1]
    const old = [...before.matchAll(/'(\w+)'::text/g)].map((match) => match[1])
    const widened = sql.match(/ADD CONSTRAINT notification_queue_entity_type_check CHECK \(([\s\S]*?)\);/)![1]
    const next = [...widened.matchAll(/'(\w+)'::text/g)].map((match) => match[1])
    expect(next).toEqual([...old, 'study_card'])
    expect(notificationEntityTypeSchema.options).toEqual(next)
  })

  it('TC-STD-MIG-04 schedules the hourly sweep only where pg_cron and pg_net exist, at minute 5', () => {
    expect(sql).toContain("IF to_regclass('cron.job') IS NULL OR to_regnamespace('net') IS NULL THEN")
    expect(sql).toContain("PERFORM cron.schedule('study-nudges', '5 * * * *', v_command)")
    expect(sql).toContain("'/api/cron/study-nudges'")
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.configure_study_nudge_scheduler\(\) FROM PUBLIC, anon, authenticated/)
  })

  it('TC-STD-MIG-05 lists distinct candidate owners by keyset, service-role only, within the 1,000-row cap', () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.study_nudge_candidates\(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 1000\)/)
    expect(sql).toMatch(/UNION\s+SELECT r\.user_id FROM public\.study_card_reviews r/)
    expect(sql).toContain('WHERE p_after IS NULL OR candidate.user_id > p_after')
    expect(sql).toContain('LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 1000)')
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.study_nudge_candidates\(uuid, integer\) FROM PUBLIC, anon, authenticated/)
  })
})
