import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const sources = [
  'app/api/inbox/sync/route.ts',
  'app/api/inbox/triage/route.ts',
  // The mail-send billing gate moved from the route into the shared service the
  // session and agent routes both call; the gate + 503 behavior lives here now.
  'lib/mail/sendUserMail.ts',
  'lib/billing/mediaEntitlements.ts',
  'lib/automations/api.ts',
  'lib/automations/contractExecutor.ts',
].map((path) => ({ path, source: readFileSync(join(process.cwd(), path), 'utf8') }))

describe('provider-neutral paid gates', () => {
  it('uses the production effective-tier resolver everywhere in scope', () => {
    for (const { path, source } of sources) {
      expect(source, path).toContain('resolveFreshBillingTier')
      expect(source, path).not.toContain('DEV_ACCOUNT_IDS')
      expect(source, path).not.toContain(".select('billing_tier')")
      expect(source, path).not.toContain("raw.includes('8')")
    }
  })

  it('returns 503 rather than bypassing route gates when entitlement lookup fails', () => {
    for (const route of sources.filter(({ path }) => path.startsWith('app/api/') || path === 'lib/mail/sendUserMail.ts')) {
      expect(route.source, route.path).toContain("code: 'ENTITLEMENT_UNAVAILABLE'")
      // 503 may be returned by a route (NextResponse ... { status: 503 }) or by
      // the shared service (return { status: 503, body: ... }); match both.
      expect(route.source, route.path).toContain('status: 503')
      expect(route.source, route.path).not.toContain('allow through')
    }
  })

  it('does not log private email subjects from automation classification', () => {
    const executor = sources.find(({ path }) => path.endsWith('contractExecutor.ts'))!.source
    expect(executor).not.toContain('"${email.subject')
    expect(executor).not.toContain("'(no subject)'")
    expect(executor).toContain("console.log('[gmail.clean] classification'")
  })
})
