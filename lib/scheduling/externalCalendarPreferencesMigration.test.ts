import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715167000_harden_external_calendar_preferences.sql'),
  'utf8',
)

describe('external calendar preference migration', () => {
  it('TC-CALENDAR-PREF-MIG-01: clears scheduling preferences when sync is disabled', () => {
    expect(migration).toContain('WHERE sync_enabled = false')
    expect(migration).toContain('NEW.is_write_default := false')
    expect(migration).toContain('NEW.use_for_availability := false')
  })

  it('TC-CALENDAR-PREF-MIG-02: coerces unsupported, inactive, and read-only preferences without breaking discovery', () => {
    expect(migration).toContain("v_provider NOT IN ('google', 'microsoft')")
    expect(migration).toContain("v_status IS DISTINCT FROM 'active'")
    expect(migration).toContain('NEW.is_read_only = true')
    expect(migration).toContain('UPDATE public.external_calendars ec')
    expect(migration).toContain('Coerce')
    expect(migration).not.toContain("RAISE EXCEPTION 'Calendar is not an active")
    expect(migration).toContain('ALTER COLUMN use_for_availability SET DEFAULT false')
    expect(migration).toContain("IF TG_OP = 'INSERT'")
  })

  it('TC-CALENDAR-PREF-MIG-03: serializes and atomically replaces same-provider defaults', () => {
    expect(migration).toContain('pg_advisory_xact_lock')
    expect(migration).toContain("hashtextextended('scholarcal:calendar-preferences', 0)")
    expect(migration).toContain('other_integration.provider = v_provider')
    expect(migration).toContain('external_calendars_preferences_guard')
    expect(migration).toContain('BEFORE INSERT OR UPDATE OF')
    expect(migration).toContain('external_calendars_preferences_serialize')
    expect(migration).toContain('FOR EACH STATEMENT')
    expect(migration).toContain(
      'NEW.is_write_default IS DISTINCT FROM OLD.is_write_default',
    )
  })

  it('TC-CALENDAR-PREF-MIG-04: normalizes duplicate legacy defaults deterministically', () => {
    expect(migration).toContain('row_number() OVER')
    expect(migration).toContain('PARTITION BY ec.user_id, ci.provider')
    expect(migration).toContain('ranked.position > 1')
  })

  it('TC-CALENDAR-PREF-MIG-05: locks settings writes across cleanup and trigger installation', () => {
    expect(migration).toContain(
      'LOCK TABLE public.calendar_integrations, public.external_calendars',
    )
    expect(migration).toContain('IN SHARE ROW EXCLUSIVE MODE')
    expect(migration.indexOf('LOCK TABLE')).toBeLessThan(
      migration.indexOf('UPDATE public.external_calendars'),
    )
  })

  it('TC-CALENDAR-PREF-MIG-06: clears preferences when an integration expires or changes provider', () => {
    expect(migration).toContain('clear_inactive_calendar_preferences')
    expect(migration).toContain('NEW.provider IS DISTINCT FROM OLD.provider')
    expect(migration).toContain("NEW.status IS DISTINCT FROM 'active'")
    expect(migration).toContain('calendar_integrations_preferences_guard')
    expect(migration).toContain('calendar_integrations_preferences_serialize')
    expect(migration).toContain('AFTER UPDATE OF provider, status')
  })

  it('TC-CALENDAR-PREF-MIG-07: acquires serialization before row locks on both relations', () => {
    const externalStatementGuard = migration.indexOf(
      'CREATE TRIGGER external_calendars_preferences_serialize',
    )
    const externalRowGuard = migration.indexOf(
      'CREATE TRIGGER external_calendars_preferences_guard',
    )
    expect(externalStatementGuard).toBeGreaterThan(-1)
    expect(externalStatementGuard).toBeLessThan(externalRowGuard)
    expect(migration).toMatch(
      /CREATE TRIGGER external_calendars_preferences_serialize\s+BEFORE UPDATE[\s\S]*?FOR EACH STATEMENT/,
    )
    expect(migration).toMatch(
      /CREATE TRIGGER calendar_integrations_preferences_serialize\s+BEFORE UPDATE OF provider, status[\s\S]*?FOR EACH STATEMENT/,
    )
  })

  it('TC-CALENDAR-PREF-MIG-08: discovery and provider-bucket moves require deliberate reselection', () => {
    expect(migration).toMatch(
      /IF TG_OP = 'INSERT' THEN\s+NEW\.is_write_default := false;\s+NEW\.use_for_availability := false;/,
    )
    expect(migration).toContain(
      'ELSIF NEW.connection_id IS DISTINCT FROM OLD.connection_id THEN',
    )
    expect(migration).toContain('Moving a row between integrations/provider buckets')
  })
})
