import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715153000_protect_weekly_quota_resource_integrity.sql'),
  'utf8',
)

describe('weekly quota resource integrity migration', () => {
  it('makes note and meeting reservation bindings immutable to clients', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.protect_bound_weekly_usage_resource()')
    expect(migration).toContain('NEW.usage_reservation_id IS DISTINCT FROM OLD.usage_reservation_id')
    expect(migration).toContain('BEFORE UPDATE OF usage_reservation_id OR DELETE ON public.notes')
    expect(migration).toContain('BEFORE UPDATE OF usage_reservation_id, recording_quota_exempt_reason OR DELETE ON public.meeting_sessions')
    expect(migration).toContain('Quota-backed resources must be soft deleted')
  })

  it('charges recording inserts while leaving scheduled placeholders unmetered', () => {
    const insertBranch = migration.slice(
      migration.indexOf("IF TG_OP = 'INSERT' THEN"),
      migration.indexOf(
        '  IF NEW.usage_reservation_id IS NOT NULL THEN',
        migration.indexOf('-- Completed/failed/canceled'),
      ),
    )
    const scheduledBranch = migration.slice(
      migration.indexOf("IF NEW.status::text = 'scheduled' THEN"),
      migration.indexOf("-- Completed/failed/canceled", migration.indexOf("IF NEW.status::text = 'scheduled' THEN")),
    )
    expect(insertBranch).toContain("COALESCE(auth.role(), '') = 'service_role'")
    expect(insertBranch).toContain("NEW.metadata ->> 'quota_exempt_reason' = 'note_import'")
    expect(insertBranch).toContain("NEW.status::text = 'scheduled'")
    expect(scheduledBranch).toContain('Scheduled meetings cannot consume a recording reservation')
    expect(scheduledBranch).toContain('RETURN NEW')
    expect(scheduledBranch).not.toContain('reserve_weekly_feature_usage_for_user')
    expect(migration).toContain("'meetings_recorded'::feature_key")
  })

  it('does not recharge or reject a bound meeting during a later status update', () => {
    expect(migration).toContain('IF OLD.usage_reservation_id IS NOT NULL THEN')
    expect(migration).toContain('NEW.usage_reservation_id IS DISTINCT FROM OLD.usage_reservation_id')
    expect(migration).toContain('a meeting that crosses a weekly')
  })

  it('derives the note-import exemption in the trigger instead of trusting client metadata', () => {
    expect(migration).toContain('NEW.recording_quota_exempt_reason := NULL')
    expect(migration).toContain("NEW.recording_quota_exempt_reason := 'note_import'")
    expect(migration).toContain('Recording quota exemptions are server managed')
    expect(migration).toContain("AND recording_quota_exempt_reason = 'note_import'")
  })

  it('never dereferences the meeting-only exemption column from the notes trigger', () => {
    expect(migration).toContain("IF TG_TABLE_NAME = 'meeting_sessions'")
    expect(migration).toContain('AND NEW.recording_quota_exempt_reason IS DISTINCT FROM OLD.recording_quota_exempt_reason')
  })

  it('keeps failed import cleanup atomic and service-role only', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.cleanup_failed_note_import(')
    expect(migration).toContain("IF COALESCE(auth.role(), '') <> 'service_role'")
    expect(migration).toContain('public.refund_weekly_feature_usage_for_user(')
    expect(migration).toContain('DELETE FROM public.notes')
    expect(migration).toContain('DELETE FROM public.meeting_sessions')
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.cleanup_failed_note_import(uuid, uuid, text) FROM PUBLIC')
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.cleanup_failed_note_import(uuid, uuid, text) TO service_role')
    expect(migration).not.toContain('GRANT EXECUTE ON FUNCTION public.cleanup_failed_note_import(uuid, uuid, text) TO authenticated')
  })
})
