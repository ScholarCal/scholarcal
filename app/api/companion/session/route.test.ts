import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { HANDOFF_TTL_MS } from '@/lib/companion/handoff'
import { POST, PUT } from './route'

type Row = { user_id: string; code_hash: string; challenge: string; expires_at: string; consumed_at: string | null; created_at: string }
const f = vi.hoisted(() => ({
  auth: vi.fn(), tier: vi.fn(), generate: vi.fn(), verify: vi.fn(), getUser: vi.fn(),
  rows: [] as Row[], insertError: null as unknown,
}))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: f.auth }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: f.tier }))
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { verifyOtp: f.verify } }) }))

// A tiny in-memory stand-in for the PostgREST calls the route makes.
function table() {
  const filters: Array<(row: Row) => boolean> = []
  let op: 'update' | 'delete' | null = null
  let patch: Partial<Row> = {}
  const q: any = {
    insert: async (row: Row) => { if (f.insertError) return { error: f.insertError }; f.rows.push({ ...row, consumed_at: row.consumed_at ?? null }); return { error: null } },
    update: (next: Partial<Row>) => { op = 'update'; patch = next; return q },
    delete: () => { op = 'delete'; return q },
    eq: (k: keyof Row, v: unknown) => { filters.push(r => r[k] === v); return q },
    is: (k: keyof Row, v: unknown) => { filters.push(r => r[k] === v); return q },
    gt: (k: keyof Row, v: string) => { filters.push(r => String(r[k]) > v); return q },
    lt: (k: keyof Row, v: string) => { filters.push(r => String(r[k]) < v); return q },
    select: () => q,
    maybeSingle: async () => {
      const hit = f.rows.find(r => filters.every(fn => fn(r)))
      if (hit && op === 'update') Object.assign(hit, patch)
      return { data: hit ? { user_id: hit.user_id, challenge: hit.challenge } : null, error: null }
    },
    then: (resolve: (v: unknown) => void) => {
      if (op === 'delete') f.rows = f.rows.filter(r => !filters.every(fn => fn(r)))
      resolve({ error: null })
    },
  }
  return q
}
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => table(), auth: { admin: { generateLink: f.generate, getUserById: f.getUser } } }),
}))

const origin = 'https://scholarcal.com'
const verifier = 'v'.repeat(43)
const challenge = createHash('sha256').update(verifier).digest('base64url')
function req(method: string, body: unknown, extra: Record<string, string> = {}) {
  return new Request(origin + '/api/companion/session', { method,
    headers: { origin, 'sec-scholarcal-companion': '1', 'content-type': 'application/json', ...extra },
    body: JSON.stringify(body),
  })
}
async function mint() {
  const response = await POST(req('POST', { challenge }))
  expect(response.status).toBe(200)
  return (await response.json()).code as string
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.useRealTimers()
  f.rows = []
  f.insertError = null
  f.auth.mockResolvedValue({ authMode: 'cookie', user: { id: 'u', email: 'owner@example.com', email_confirmed_at: 'today' } })
  f.tier.mockResolvedValue('pro')
  f.getUser.mockResolvedValue({ data: { user: { id: 'u', email: 'owner@example.com' } } })
  f.generate.mockResolvedValue({ data: { user: { id: 'u' }, properties: { hashed_token: 'server-only' } }, error: null })
  f.verify.mockResolvedValue({ error: null })
})

it('TC-CMP-SES-01: mints a 60-second code bound to the challenge without touching the magic link', async () => {
  const response = await POST(req('POST', { challenge }))
  const body = await response.json()
  expect(body.userId).toBe('u')
  expect(body.code).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(body).not.toHaveProperty('proof')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(f.generate).not.toHaveBeenCalled()
  expect(f.rows).toHaveLength(1)
  expect(f.rows[0].code_hash).not.toBe(body.code)
  expect(f.rows[0].challenge).toBe(challenge)
  expect(Date.parse(f.rows[0].expires_at) - Date.parse(f.rows[0].created_at)).toBe(HANDOFF_TTL_MS)
})

it('TC-PRC-CMP-02: every desktopCompanion tier (Plus, Pro, Team, dev) can mint a handoff code', async () => {
  for (const plan of ['pro', 'max', 'team_pro', 'team_max', 'dev']) {
    f.tier.mockResolvedValueOnce(plan)
    expect((await POST(req('POST', { challenge }))).status, plan).toBe(200)
  }
  expect(f.rows).toHaveLength(5)
})

it('TC-CMP-SES-02: refuses page scripts, cross-origin, missing challenges, anonymous and free callers', async () => {
  // A same-origin page script cannot send Sec- headers; the old custom header is not enough.
  const page = new Request(origin + '/api/companion/session', { method: 'POST',
    headers: { origin, 'x-scholarcal-companion': '1' }, body: JSON.stringify({ challenge }) })
  expect((await POST(page)).status).toBe(403)
  expect((await POST(req('POST', { challenge }, { origin: 'https://other.example' }))).status).toBe(403)
  expect((await POST(req('POST', {}))).status).toBe(400)
  expect((await POST(req('POST', { challenge: 'short' }))).status).toBe(400)
  f.auth.mockResolvedValueOnce(null)
  expect((await POST(req('POST', { challenge }))).status).toBe(401)
  f.auth.mockResolvedValueOnce({ authMode: 'api_key', user: { id: 'u', email: 'owner@example.com', email_confirmed_at: 'today' } })
  expect((await POST(req('POST', { challenge }))).status).toBe(401)
  f.tier.mockResolvedValueOnce('free')
  expect((await POST(req('POST', { challenge }))).status).toBe(403)
  expect(f.rows).toHaveLength(0)
})

it('TC-CMP-SES-03: redeems once with the verifier and creates the session on the server', async () => {
  const code = await mint()
  expect((await PUT(req('PUT', { code, verifier }))).status).toBe(204)
  expect(f.verify).toHaveBeenCalledWith({ type: 'magiclink', token_hash: 'server-only' })
  expect((await PUT(req('PUT', { code, verifier }))).status).toBe(401)
  expect(f.verify).toHaveBeenCalledTimes(1)
})

it('TC-CMP-SES-04: a wrong verifier fails and burns the code', async () => {
  const code = await mint()
  expect((await PUT(req('PUT', { code, verifier: 'w'.repeat(43) }))).status).toBe(401)
  expect((await PUT(req('PUT', { code, verifier }))).status).toBe(401)
  expect(f.generate).not.toHaveBeenCalled()
})

it('TC-CMP-SES-05: an expired code is rejected', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T12:00:00Z'))
  const code = await mint()
  vi.setSystemTime(new Date('2026-11-19T12:01:01Z'))
  expect((await PUT(req('PUT', { code, verifier }))).status).toBe(401)
  expect(f.generate).not.toHaveBeenCalled()
})

it('TC-CMP-SES-06: redemption needs the desktop header and well-formed values, and re-checks the plan', async () => {
  const code = await mint()
  const page = new Request(origin + '/api/companion/session', { method: 'PUT',
    headers: { origin, 'x-scholarcal-companion': '1' }, body: JSON.stringify({ code, verifier }) })
  expect((await PUT(page)).status).toBe(403)
  expect((await PUT(req('PUT', { code }))).status).toBe(400)
  f.tier.mockResolvedValueOnce('free')
  expect((await PUT(req('PUT', { code, verifier }))).status).toBe(403)
  expect(f.verify).not.toHaveBeenCalled()
})
