import { beforeEach, describe, expect, it, vi } from 'vitest'

const { auth, tier } = vi.hoisted(() => ({ auth: vi.fn(), tier: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: auth }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: tier }))

import { GET, PUT } from './route'

const put = (body: unknown) => new Request('https://scholarcal.com/api/companion/calendars', { method: 'PUT', body: JSON.stringify(body) })

function db(updateError: unknown = null, hasRow = true) {
  const update = vi.fn((_patch: unknown) => ({ eq: () => ({ select: async () => ({ data: updateError || !hasRow ? [] : [{ user_id: 'u1' }], error: updateError }) }) }))
  const insert = vi.fn((value: Record<string, unknown>) => ({ select: async () => ({ data: [{ user_id: value.user_id }], error: null }) }))
  const rows: Record<string, unknown> = {
    shared_calendars: [{ id: '11111111-1111-1111-1111-111111111111', name: 'Business', color: '#f00' }],
    shared_calendar_members: [],
    external_calendars: [
      { id: '22222222-2222-2222-2222-222222222222', external_id: 'ethan@gmail.com', name: 'ethan@gmail.com', connection_id: 'c1', sync_enabled: true },
      { id: '33333333-3333-3333-3333-333333333333', external_id: 'off', name: 'Off', connection_id: 'c1', sync_enabled: false },
    ],
    calendar_integrations: [{ id: 'c1', provider: 'google' }],
    user_settings: { companion_hidden_calendar_ids: null },
  }
  return {
    update,
    insert,
    client: {
      from: (table: string) => {
        const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows[table] }), update, insert }
        q.then = (resolve: (v: unknown) => void) => resolve({ data: rows[table] })
        return q
      },
    },
  }
}

describe('/api/companion/calendars (CMP-014)', () => {
  beforeEach(() => { auth.mockReset(); tier.mockReset() })

  it('TC-CMP-CAL-03: lists ScholarCal, shared and connected calendars and saves the validated unticked set', async () => {
    const fake = db()
    auth.mockResolvedValue({ user: { id: 'u1' }, supabase: fake.client })
    tier.mockResolvedValue('dev')
    const listed = await (await GET(new Request('https://scholarcal.com/api/companion/calendars'))).json()
    expect(listed).toEqual({ hidden: null, calendars: [
      { id: 'scholarcal', name: 'ScholarCal', kind: 'scholarcal' },
      { id: 'shared:11111111-1111-1111-1111-111111111111', name: 'Business', kind: 'shared', color: '#f00' },
      { id: 'external:google:ethan@gmail.com', name: 'ethan@gmail.com', kind: 'external', provider: 'google', color: null },
    ] })
    expect((await PUT(put({ hidden: ['external:google:ethan@gmail.com'] }))).status).toBe(200)
    expect(fake.update).toHaveBeenCalledWith({ companion_hidden_calendar_ids: ['external:google:ethan@gmail.com'] })
    expect((await PUT(put({ hidden: [] }))).status).toBe(200)
    expect(fake.update).toHaveBeenLastCalledWith({ companion_hidden_calendar_ids: null })
    expect((await PUT(put({ hidden: ['not-a-calendar'] }))).status).toBe(400)
  })

  it('TC-CMP-CAL-04: a user without a settings row gets one created, so the saved selection is really stored', async () => {
    const fake = db(null, false)
    auth.mockResolvedValue({ user: { id: 'u9' }, supabase: fake.client })
    tier.mockResolvedValue('dev')
    const response = await PUT(put({ hidden: ['external:google:ethan@gmail.com'] }))
    expect(response.status).toBe(200)
    expect(fake.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'u9', companion_hidden_calendar_ids: ['external:google:ethan@gmail.com'], timezone: 'UTC' }))
  })

  it('reports a pending migration instead of failing silently, and gates on the companion plan', async () => {
    auth.mockResolvedValue({ user: { id: 'u1' }, supabase: db({ code: '42703', message: 'column companion_hidden_calendar_ids does not exist' }).client })
    tier.mockResolvedValueOnce('max')
    const response = await PUT(put({ hidden: null }))
    expect([response.status, (await response.json()).code]).toEqual([503, 'MIGRATION_PENDING'])
    tier.mockResolvedValueOnce('free')
    expect((await GET(new Request('https://scholarcal.com/api/companion/calendars'))).status).toBe(403)
  })
})
