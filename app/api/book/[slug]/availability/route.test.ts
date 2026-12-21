import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeBookingDb } from '@/lib/bookingLinks/testDb'

const state = vi.hoisted(() => ({ db: null as any, tier: 'free' as string }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.db }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: vi.fn(async () => state.tier) }))

import { GET } from './route'

const OWNER = '00000000-0000-4000-8000-0000000000aa'
const SLUG = 'book-0123456789abcdef01234567'
const LINK = { id: '00000000-0000-4000-8000-0000000000b1', owner_user_id: OWNER, slug: SLUG, destination_kind: 'personal', shared_calendar_id: null, external_calendar_id: null, duration_minutes: 30, availability_rules: null, reminder_schedule: null }

const SECRET_EVENT = { start_time: new Date(Date.now() + 3 * 86400_000).toISOString(), end_time: new Date(Date.now() + 3 * 86400_000 + 3600_000).toISOString(), all_day: false, title: 'Therapy with Dr. Secret', description: 'private', location: '12 Hidden St', attendees: ['someone@private.test'] }

function setup(overrides: Record<string, any> = {}, budget: any = true) {
  state.db = makeBookingDb({
    booking_links: LINK, user_settings: { timezone: 'America/New_York' }, user_events: [SECRET_EVENT], booking_link_reservations: [],
    booking_page_branding: null, ...overrides,
  }, (name) => name === 'consume_booking_link_budget' ? (budget instanceof Error ? { data: null, error: { code: 'XX' } } : { data: budget, error: null }) : { data: null, error: null })
}
const get = (slug = SLUG, ip = '198.51.100.4') => GET(new Request(`https://scholarcal.com/api/book/${slug}/availability`, { headers: { 'x-forwarded-for': ip } }), { params: Promise.resolve({ slug }) })

describe('GET /api/book/[slug]/availability (guest, no session)', () => {
  beforeEach(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role'; state.tier = 'free'; setup() })

  it('TC-BKL-02: returns only open start/end pairs and never event details or owner identifiers', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(Object.keys(body).sort()).toEqual(['branding', 'durationMinutes', 'slots', 'slug', 'timezone'])
    expect(body.slots.length).toBeGreaterThan(0)
    for (const slot of body.slots) expect(Object.keys(slot).sort()).toEqual(['end', 'start'])
    const text = JSON.stringify(body)
    for (const secret of ['Therapy', 'private', 'Hidden', 'someone@', OWNER, LINK.id]) expect(text).not.toContain(secret)
    const eventSelect = state.db.calls.find((c: any) => c.table === 'user_events' && c.op === 'select')
    expect(eventSelect.args[0]).toBe('start_time,end_time,all_day')
    const linkSelect = state.db.calls.find((c: any) => c.table === 'booking_links' && c.op === 'select')
    expect(linkSelect.args[0]).not.toBe('*')
    // The owner's busy hour is not offered.
    const busyStart = new Date(SECRET_EVENT.start_time).getTime(); const busyEnd = new Date(SECRET_EVENT.end_time).getTime()
    for (const slot of body.slots) expect(new Date(slot.start).getTime() < busyEnd && new Date(slot.end).getTime() > busyStart).toBe(false)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('TC-BKL-07: a booking on another of the owner\'s links blocks its time here until the owner deletes its event', async () => {
    const free = (await (await get()).json()).slots as Array<{ start: string; end: string }>
    const target = free[2]
    const other = { booking_link_id: '00000000-0000-4000-8000-0000000000b9', slot_start: target.start, slot_end: target.end, status: 'confirmed', event_id: 'evt-other', event_linked_at: '2026-11-19T00:00:00Z' }
    setup({ booking_link_reservations: [other] })
    const blocked = (await (await get()).json()).slots as Array<{ start: string; end: string }>
    expect(blocked.some(slot => slot.start < target.end && slot.end > target.start)).toBe(false)
    // The owner deletes the booked event: the FK clears event_id, the reservation stays 'confirmed'.
    setup({ booking_link_reservations: [{ ...other, event_id: null }] })
    const freed = (await (await get()).json()).slots
    expect(freed).toContainEqual(target)
  })

  it('TC-BKL-04: rejects malformed slugs before touching the database', async () => {
    const response = await get('Robert%27);DROP')
    expect(response.status).toBe(404)
    expect(state.db.from).not.toHaveBeenCalled()
    expect(state.db.rpc).not.toHaveBeenCalled()
  })

  it('TC-BKL-04: unknown slugs return the same 404 as inactive ones (no enumeration)', async () => {
    setup({ booking_links: null })
    const response = await get('book-ffffffffffffffffffffffff')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'This booking link is unavailable.' })
  })

  it('TC-BKL-04: returns 429 once the per-IP/per-link budget is spent', async () => {
    setup({}, false)
    const response = await get()
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('60')
    expect(state.db.from).not.toHaveBeenCalled()
    const args = state.db.rpc.mock.calls[0][1]
    expect(args.p_action).toBe('view')
    expect(args.p_link_digest).toMatch(/^[0-9a-f]{64}$/)
    expect(args.p_ip_digest).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(args)).not.toContain(SLUG)
    expect(JSON.stringify(args)).not.toContain('198.51.100.4')
  })

  it('TC-BKL-06: includes branding URLs only when the owner tier allows it', async () => {
    setup({ booking_page_branding: { has_logo: true, has_background: false, background_color: '#112233', updated_at: '2026-11-19T00:00:00Z' } })
    expect((await (await get()).json()).branding).toBeNull()
    state.tier = 'max'
    const branding = (await (await get()).json()).branding
    expect(branding).toEqual({ logoUrl: `/api/book/${SLUG}/branding/logo?v=2026-11-19T00%3A00%3A00Z`, backgroundUrl: null, backgroundColor: '#112233' })
    const brandingSelect = state.db.calls.find((c: any) => c.table === 'booking_page_branding' && c.op === 'select')
    expect(brandingSelect.args[0]).not.toContain('logo_data')
  })
})
