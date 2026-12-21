import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715156000_add_atomic_billing_purchase_claims.sql'),
  'utf8',
)

describe('atomic billing purchase claims migration', () => {
  it('serializes purchases per user and blocks provider/payment-state conflicts', () => {
    expect(migration).toContain('user_id uuid NOT NULL UNIQUE')
    expect(migration).toContain("pg_advisory_xact_lock(hashtextextended('billing-purchase:'")
    expect(migration).toContain("subscription.environment = 'production'")
    for (const status of ['past_due', 'paused', 'incomplete', 'unpaid']) {
      expect(migration).toContain(`'${status}'`)
    }
  })

  it('retains an unexpired completed handoff and safely reuses only an open Stripe session', () => {
    expect(migration).toContain("v_claim.status IN ('open', 'pending', 'completed')")
    expect(migration).toContain("v_claim.status = 'open'")
    expect(migration).toContain("CASE WHEN v_claim.status = 'completed' THEN 'subscription_conflict' ELSE 'busy' END")
    expect(migration).toContain('IF v_claim.checkout_session_id IS NULL THEN')
    expect(migration).toContain("'outcome', 'resume'")
    expect(migration).toContain("'claimToken', v_claim.claim_token")
    expect(migration).toContain('FUNCTION public.bind_stripe_purchase_claim_request')
    expect(migration).toContain('checkout_request_fingerprint = p_fingerprint')
  })

  it('is service-only and binds settlement to user plus random claim token', () => {
    expect(migration).toContain("COALESCE(auth.role(), '') <> 'service_role'")
    expect(migration).toContain('AND claim_token = p_claim_token')
    expect(migration).toContain('REVOKE ALL ON public.billing_purchase_claims FROM anon, authenticated')
  })

  it('atomically locks, persists, refreshes, and settles a verified App Store purchase', () => {
    expect(migration).toContain('FUNCTION public.complete_app_store_purchase_claim')
    expect(migration).toContain('FOR UPDATE;')
    expect(migration).toContain('PERFORM public.upsert_app_store_provider_subscription(')
    expect(migration).toContain("status = 'completed'")
    expect(migration).toContain('public.refresh_effective_billing_tier(p_user_id)')
    expect(migration).toContain("p_provider = 'app_store' THEN interval '2 hours'")
    expect(migration).toContain("lease_expires_at = 'infinity'::timestamptz")
    expect(migration).toContain("WHEN v_claim.lease_expires_at = 'infinity'::timestamptz THEN NULL")
    expect(migration).toContain('FUNCTION public.complete_matching_app_store_purchase_claim')
    expect(migration).toContain('attempt_started_at = v_now')
    expect(migration).toContain("p_source_signed_at >= attempt_started_at - interval '5 minutes'")
  })
})
