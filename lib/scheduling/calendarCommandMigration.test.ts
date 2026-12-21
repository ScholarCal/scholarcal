import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  new URL('../../supabase/migrations_archive/20260715160000_calendar_command_reliability.sql', import.meta.url),
  'utf8',
)

describe('calendar command reliability migration', () => {
  it('adds explicit default-write and availability calendar preferences', () => {
    expect(migration).toContain('is_write_default')
    expect(migration).toContain('use_for_availability')
  })

  it('stores one provider replica per event and target calendar', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.event_replicas')
    expect(migration).toContain('UNIQUE (user_event_id, external_calendar_row_id)')
  })

  it('makes provider retries idempotent and observable', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.event_provider_operations')
    expect(migration).toContain('UNIQUE (user_id, idempotency_key)')
    expect(migration).toContain("status IN ('pending', 'retry')")
  })

  it('claims idempotency keys atomically before canonical writes', () => {
    expect(migration).toContain('FUNCTION public.claim_event_command')
    expect(migration).toContain('FOR UPDATE')
    expect(migration).toContain("v_command.status = 'failed'")
    expect(migration).toContain('user_events_user_last_command_uidx')
  })

  it('claims due provider retries with leases and skip-locked concurrency', () => {
    expect(migration).toContain('FUNCTION public.claim_event_provider_operations')
    expect(migration).toContain('FOR UPDATE SKIP LOCKED')
    expect(migration).toContain("status IN ('pending', 'retry')")
    expect(migration).toContain('attempts < 8')
    expect(migration).toContain('TO service_role')
  })
})
