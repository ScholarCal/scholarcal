import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(__dirname, '../..')
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')
const migration = read('supabase/migrations/20261118120000_gate_idle_worker_cron_jobs.sql')
const collapse = (sql: string) => sql.replace(/\s+/g, ' ')

describe('worker cron due-work gate migration (PERF-009)', () => {
  it('TC-CRON-GATE-01: guards pg_cron and queue tables and only alters existing jobs by name', () => {
    expect(migration).toContain("to_regclass('cron.job') IS NULL")
    expect(migration).toContain("to_regclass('public.a2a_outbound_tasks') IS NULL")
    expect(migration).toContain("to_regclass('public.workflow_dispatch_jobs') IS NULL")
    expect(migration).toContain("WHERE jobname IN ('poll-a2a-outbound', 'workflow-dispatch-processor')")
    expect(migration).toContain('cron.alter_job(')
    expect(migration).not.toMatch(/cron\.schedule\(|cron\.unschedule\(/)
    // reminders-dispatch keeps its heartbeat cadence.
    expect(migration).not.toMatch(/jobname\s*(=|IN)[^;]*'reminders-dispatch'/)
  })

  it('TC-CRON-GATE-02: is idempotent and preserves the live command (url, headers, vault lookups)', () => {
    expect(migration).toContain("position('scholarcal:due-work-gate' IN v_job.command) > 0")
    expect(migration).toContain("regexp_replace(v_job.command, ';\\s*$', '') || v_gate")
    expect(migration).not.toMatch(/https?:\/\//)
    expect(migration).not.toMatch(/decrypted_secrets/)
  })

  it('TC-CRON-GATE-03: A2A gate mirrors pollOutboundA2ATasks due predicate', () => {
    const outbound = collapse(read('lib/a2a/outbound.ts'))
    expect(outbound).toContain(".in('status', ['submitted', 'working', 'input-required']) .lte('next_poll_at', new Date().toISOString())")
    expect(collapse(migration)).toContain("WHERE status IN ('submitted', 'working', 'input-required') AND next_poll_at <= now()")
  })

  it('TC-CRON-GATE-04: workflow gate mirrors claimWorkflowDispatchJobs including expired-lease recovery', () => {
    const queue = collapse(read('lib/workflows/dispatchQueue.ts'))
    expect(queue).toContain('const DEFAULT_LEASE_MS = 90_000')
    expect(queue).toContain('and(status.in.(queued,retry),next_attempt_at.lte.${nowIso}),and(status.eq.running,lease_expires_at.lt.${expiredLeaseIso})')
    expect(collapse(migration)).toContain(
      "WHERE (status IN ('queued', 'retry') AND next_attempt_at <= now()) OR (status = 'running' AND lease_expires_at < now() - interval '90 seconds')",
    )
  })

  it('TC-CRON-GATE-05: both jobs keep an unconditional 15-minute recovery sweep', () => {
    expect(migration.match(/OR date_part\('minute', now\(\)\)::int % 15 = 0;/g)).toHaveLength(2)
  })
})
