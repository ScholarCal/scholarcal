import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715143100_add_atomic_weekly_feature_quotas.sql'),
  'utf8',
)

describe('weekly quota migration security', () => {
  it('never exposes usage refunds to authenticated clients', () => {
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.refund_weekly_feature_usage_for_user(uuid, uuid, text) TO service_role;',
    )
    expect(migration).toContain("IF COALESCE(auth.role(), '') <> 'service_role' THEN")
    expect(migration).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.refund_weekly_feature_usage[^\n]* TO authenticated;/)
    expect(migration).not.toContain('CREATE OR REPLACE FUNCTION public.refund_weekly_feature_usage(')
  })

  it('accepts supplied note and meeting reservations only in the current UTC week', () => {
    const currentWeekCheck = "reservation.week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'"
    expect(migration.split(currentWeekCheck)).toHaveLength(3)
    expect(migration.match(/reservation\.units = 1/g)).toHaveLength(2)
  })

  it('defines the exact launch limits and team mirrors', () => {
    for (const row of [
      "('free',     'notes_created',          true, 10)",
      "('free',     'meetings_recorded',      true, 1)",
      "('free',     'meetings_transcription', true, 30)",
      "('free',     'ai_scheduling',          true, 10)",
      "('pro',      'notes_created',          true, 40)",
      "('pro',      'meetings_recorded',      true, 4)",
      "('pro',      'meetings_transcription', true, 180)",
      "('pro',      'ai_scheduling',          true, 60)",
      "('team_pro', 'notes_created',          true, 40)",
      "('max',      'notes_created',          true, 100)",
      "('max',      'meetings_recorded',      true, 12)",
      "('max',      'meetings_transcription', true, 480)",
      "('max',      'ai_scheduling',          true, 250)",
      "('team_max', 'notes_created',          true, 100)",
    ]) {
      expect(migration).toContain(row)
    }
  })
})
