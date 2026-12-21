import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  new URL('../../supabase/migrations_archive/20260715151000_add_meeting_audio_segment_jobs.sql', import.meta.url),
  'utf8',
)

describe('meeting audio segment job migration', () => {
  it('durably keys a segment to its owner, meeting, index, digest, units, and reservation', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.meeting_audio_segment_jobs')
    expect(migration).toContain('UNIQUE (user_id, meeting_id, segment_index)')
    expect(migration).toContain("audio_sha256 ~ '^[0-9a-f]{64}$'")
    expect(migration).toContain('usage_reservation_id uuid')
    expect(migration).toContain('attempt_token uuid')
    expect(migration).toContain('lease_expires_at timestamptz')
    expect(migration).toContain("status IN ('processing', 'succeeded', 'failed')")
  })

  it('serializes claims and makes active same-digest work retry instead of re-executing', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.claim_meeting_audio_segment')
    expect(migration).toContain('pg_advisory_xact_lock')
    expect(migration).toMatch(/status = 'processing'[\s\S]+lease_expires_at > v_now[\s\S]+\'outcome\', \'processing\'/)
    expect(migration).toMatch(/status = 'succeeded'[\s\S]+\'outcome\', \'succeeded\'/)
    expect(migration).toContain("v_job.audio_sha256 <> v_hash OR v_job.units <> p_units")
    expect(migration).toContain("v_now + interval '15 minutes'")
  })

  it('binds the exact deterministic quota reservation before completion', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.attach_meeting_audio_segment_reservation')
    expect(migration).toContain("feature = 'meetings_transcription'::feature_key")
    expect(migration).toContain("'meeting-audio:' || v_job.meeting_id::text || ':' || v_job.segment_index::text")
    expect(migration).toMatch(/complete_meeting_audio_segment[\s\S]+v_job\.usage_reservation_id IS NULL/)
  })

  it('allows only the active service-owned attempt to refund and fail atomically', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.settle_meeting_audio_segment_without_usage_for_user')
    expect(migration).toContain("COALESCE(auth.role(), '') <> 'service_role'")
    expect(migration).toContain('v_job.attempt_token IS DISTINCT FROM p_attempt_token')
    expect(migration).toContain('public.refund_weekly_feature_usage_for_user')
    expect(migration).toMatch(/refund_weekly_feature_usage_for_user[\s\S]+UPDATE public\.meeting_audio_segment_jobs/)
    expect(migration).toContain('TO service_role;')
    expect(migration).toContain('REVOKE ALL ON public.meeting_audio_segment_jobs FROM anon, authenticated')
  })
})
