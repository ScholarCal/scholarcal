import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715157000_secure_app_review_and_claim_operations.sql'),
  'utf8',
)

describe('App Store operator controls migration', () => {
  it('uses an immutable per-attempt timestamp for delayed StoreKit claim matching', () => {
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS attempt_started_at')
    expect(migration).toContain('FUNCTION public.protect_billing_purchase_attempt_start')
    expect(migration).toContain('NEW.claim_token IS DISTINCT FROM OLD.claim_token')
    expect(migration).toContain('NEW.attempt_started_at := OLD.attempt_started_at')
    expect(migration).toContain("p_source_signed_at >= attempt_started_at - interval '5 minutes'")
    expect(migration).not.toContain("p_source_signed_at >= created_at - interval '5 minutes'")
  })

  it('releases only indefinitely pending App Store claims under the purchase advisory lock', () => {
    expect(migration).toContain('FUNCTION public.operator_release_pending_app_store_claim')
    expect(migration).toContain("COALESCE(auth.role(), '') <> 'service_role'")
    expect(migration).toContain("pg_advisory_xact_lock(hashtextextended('billing-purchase:'")
    expect(migration).toContain("v_claim.provider <> 'app_store'")
    expect(migration).toContain("v_claim.status <> 'pending'")
    expect(migration).toContain('isfinite(v_claim.lease_expires_at)')
  })

  it('requires substantial operator evidence and writes an append-only audit record', () => {
    expect(migration).toContain('char_length(v_reason) NOT BETWEEN 20 AND 500')
    expect(migration).toContain('char_length(v_evidence) NOT BETWEEN 20 AND 2000')
    expect(migration).toContain('INSERT INTO public.billing_purchase_claim_operator_audit')
    expect(migration).toContain("action = 'release_indefinite_app_store_claim'")
    expect(migration).toContain(
      'REVOKE ALL ON public.billing_purchase_claim_operator_audit FROM PUBLIC, anon, authenticated, service_role',
    )
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.operator_release_pending_app_store_claim(uuid, text, text, text) TO service_role',
    )
  })
})
