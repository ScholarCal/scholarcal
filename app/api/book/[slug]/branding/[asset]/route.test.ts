import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeBookingDb } from '@/lib/bookingLinks/testDb'

const state = vi.hoisted(() => ({ db: null as any, tier: 'max' as string }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.db }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: vi.fn(async () => state.tier) }))

import { GET } from './route'

const OWNER = '00000000-0000-4000-8000-0000000000aa'
const SLUG = 'book-0123456789abcdef01234567'
const PIXEL = 'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='
const get = (asset: string) => GET(new Request(`https://scholarcal.com/api/book/${SLUG}/branding/${asset}`), { params: Promise.resolve({ slug: SLUG, asset }) })

describe('GET /api/book/[slug]/branding/[asset]', () => {
  beforeEach(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role'; state.tier = 'max'
    state.db = makeBookingDb({ booking_links: { id: 'l1', owner_user_id: OWNER, slug: SLUG }, booking_page_branding: { logo_data: `data:image/webp;base64,${PIXEL}` } },
      () => ({ data: true, error: null }))
  })

  it('TC-BKL-06: serves the owner logo as WebP with nosniff, filtered to the link owner', async () => {
    const response = await get('logo')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/webp')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(state.db.calls).toContainEqual({ table: 'booking_page_branding', op: 'eq', args: ['user_id', OWNER] })
  })

  it('TC-BKL-06: stops serving branding once the owner is below the branding tier', async () => {
    state.tier = 'free'
    expect((await get('logo')).status).toBe(404)
  })

  it('rejects unknown asset names', async () => {
    expect((await get('logo_data')).status).toBe(404)
    expect(state.db.from).not.toHaveBeenCalled()
  })
})
