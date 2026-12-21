import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const route = readFileSync(join(process.cwd(), 'app/api/billing/subscription/route.ts'), 'utf8')

describe('billing subscription snapshot', () => {
  it('uses only finite production provider rows matching the authoritative tier', () => {
    expect(route).toContain(".eq('environment', 'production')")
    expect(route).toContain('Number.isFinite(endMs) && endMs > Date.now()')
    expect(route).toContain('row.billing_tier === effectiveTier')
    expect(route).not.toContain('?? activeProviderRows[0]')
  })

  it('never exposes legacy Stripe details without an authoritative Stripe provider', () => {
    expect(route).toContain("if (effectiveProvider?.provider === 'stripe')")
    expect(route).toContain('const providerSubscription = effectiveProvider')
    expect(route).not.toContain(': subscription\n')
  })
})
