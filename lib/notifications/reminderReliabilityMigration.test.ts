import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715164000_harden_reminder_delivery.sql'),
  'utf8',
)

describe('reminder reliability migration', () => {
  it('TC-NOTIF-MIG-01: converts legacy column types instead of relying on ADD IF NOT EXISTS', () => {
    expect(migration).toContain('ALTER COLUMN reminder_schedule TYPE jsonb')
    expect(migration).toContain('coerce_legacy_reminder_schedule')
    expect(migration).toContain('reminder_migration_diagnostics')
  })

  it('TC-NOTIF-MIG-02: atomically plans and invalidates versioned event reminders', () => {
    expect(migration).toContain('FUNCTION public.sync_event_notification_jobs')
    expect(migration).toContain("pg_advisory_xact_lock(hashtextextended('event-reminders:'")
    expect(migration).toContain('trg_invalidate_event_notification_jobs')
    expect(migration).toContain('NOTIFICATION_JOB_OBSOLETE')
  })

  it('TC-NOTIF-MIG-03: claims with SKIP LOCKED and a compare-and-set token', () => {
    expect(migration).toContain('FUNCTION public.claim_notification_jobs')
    expect(migration).toContain('FOR UPDATE SKIP LOCKED')
    expect(migration).toContain('claim_token = gen_random_uuid()')
    expect(migration).toContain('v_job.claim_token IS DISTINCT FROM p_claim_token')
    expect(migration).toContain('FUNCTION public.notification_claim_is_current')
  })

  it('TC-NOTIF-MIG-04: records retry, dead-letter, expiry, and scheduler health', () => {
    expect(migration).toContain("v_status := 'dead_letter'")
    expect(migration).toContain("v_status := 'retry'")
    expect(migration).toContain("v_status := 'expired'")
    expect(migration).toContain('notification_delivery_attempts')
    expect(migration).toContain('notification_scheduler_health')
    expect(migration).toContain('configure_notification_scheduler')
    expect(migration).toContain("cron.schedule('reminders-dispatch', '*/1 * * * *', v_command)")
  })

  it('TC-NOTIF-MIG-05: keeps worker mutation functions service-role only', () => {
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.claim_notification_jobs(text, integer, timestamptz, integer) FROM PUBLIC, anon, authenticated',
    )
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.complete_notification_job(uuid, uuid, boolean, boolean, text, text, text, text, timestamptz) TO service_role',
    )
    expect(migration).toContain('GRANT UPDATE (status) ON public.notification_queue TO authenticated')
    expect(migration).toContain("status = 'read'")
  })
})
