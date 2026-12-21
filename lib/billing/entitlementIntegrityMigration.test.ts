import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations_archive/20260715155000_harden_provider_entitlement_integrity.sql'),
  'utf8',
)

const resolver = migration.slice(
  migration.indexOf('CREATE OR REPLACE FUNCTION public.effective_billing_tier'),
  migration.indexOf('REVOKE ALL ON FUNCTION public.effective_billing_tier'),
)

describe('provider entitlement integrity migration', () => {
  it('resolves paid access only from bounded production provider rows', () => {
    expect(resolver).toContain("subscription.environment = 'production'")
    expect(resolver).toContain("subscription.status IN ('active', 'trialing', 'grace_period')")
    expect(resolver).toContain('isfinite(subscription.current_period_end)')
    expect(resolver).toContain('subscription.current_period_end > now()')
    expect(resolver).toContain('subscription.grace_period_end > now()')
    expect(resolver).not.toContain("'infinity'::timestamptz")
    expect(resolver).not.toContain('legacy_tier')
    expect(resolver).not.toContain('public.user_settings')
  })

  it('quarantines malformed paid rows and prevents new null or infinite periods', () => {
    expect(migration).toContain("SET status = 'invalid_period'")
    expect(migration).toContain('ADD CONSTRAINT billing_provider_entitled_period_valid')
    expect(migration).toContain('current_period_start IS NOT NULL')
    expect(migration).toContain('current_period_end IS NOT NULL')
    expect(migration).toContain('isfinite(current_period_start)')
    expect(migration).toContain('isfinite(current_period_end)')
    expect(migration).toContain('grace_period_end > current_period_end')
  })

  it('rebuilds every legacy mirror from provider state without preserving a forged dev flag', () => {
    expect(migration).toContain('WITH resolved_tiers AS')
    expect(migration).toContain('public.effective_billing_tier(settings.user_id) AS billing_tier')
    expect(migration).toContain('UPDATE public.user_settings AS settings')
    expect(migration).toContain("WHEN resolved.billing_tier = 'free'::billing_tier THEN 'inactive'")
    expect(resolver).not.toContain("legacy_tier = 'dev'::billing_tier")
  })

  it('removes the device-snapshot absence RPC', () => {
    expect(migration).toContain(
      'DROP FUNCTION IF EXISTS public.expire_absent_app_store_subscriptions(uuid, text, text[]);',
    )
  })
})
