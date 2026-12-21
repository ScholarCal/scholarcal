import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715154000_add_meeting_artifact_jobs.sql'),
  'utf8',
)

describe('meeting artifact job migration', () => {
  it('serializes each variable-cost artifact with an expiring attempt lease', () => {
    expect(migration).toContain('UNIQUE (user_id, meeting_id, artifact_key)')
    expect(migration).toContain("status IN ('processing', 'succeeded', 'failed')")
    expect(migration).toContain("v_job.status = 'processing'")
    expect(migration).toContain('v_job.lease_expires_at > v_now')
    expect(migration).toContain("'outcome', 'processing'")
    expect(migration).toContain("'outcome', 'succeeded'")
  })

  it('uses attempt-token compare-and-set settlement and bounds paid retries', () => {
    expect(migration).toContain('attempt_count BETWEEN 1 AND 3')
    expect(migration).toContain('v_job.attempt_count >= 3')
    expect(migration).toContain('v_job.attempt_token IS DISTINCT FROM p_attempt_token')
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.complete_meeting_artifact_job(')
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.fail_meeting_artifact_job(')
  })

  it('backfills existing outputs and prevents clients from writing job state directly', () => {
    expect(migration).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE')
    expect(migration).toContain('FROM public.meeting_summaries AS summary')
    expect(migration).toContain('FROM public.meeting_recommendations AS recommendation')
    expect(migration).toContain('FROM public.meeting_action_items AS item')
    expect(migration).toContain('ON CONFLICT (user_id, meeting_id, artifact_key) DO NOTHING')
  })

  it('requires a recorded-meeting reservation or trusted note-import exemption', () => {
    expect(migration).toContain("meeting.recording_quota_exempt_reason = 'note_import'")
    expect(migration).toContain("reservation.feature = 'meetings_recorded'::feature_key")
    expect(migration).toContain("reservation.status = 'active'")
    expect(migration).toContain('A recorded-meeting reservation is required for artifact processing')
  })
})
