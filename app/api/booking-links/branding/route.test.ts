import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'

const authenticate = vi.hoisted(() => vi.fn())
const tier = vi.hoisted(() => ({ value: 'max' as string | Error }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticate }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: vi.fn(async () => { if (tier.value instanceof Error) throw tier.value; return tier.value }) }))

import { GET, PUT } from './route'

const USER_ID = '00000000-0000-4000-8000-000000000001'
let query: any
beforeEach(() => {
  tier.value = 'max'
  query = {
    select: vi.fn(() => query), eq: vi.fn(() => query), upsert: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
    single: vi.fn(async () => ({ data: { has_logo: true, has_background: false, background_color: null, updated_at: 'v1' }, error: null })),
  }
  authenticate.mockResolvedValue({ user: { id: USER_ID }, supabase: { from: vi.fn(() => query) } })
})
const put = (body: unknown) => PUT(new Request('https://scholarcal.com/api/booking-links/branding', { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) }))
async function png(width = 64, height = 64) {
  const buffer = await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer()
  return `data:image/png;base64,${buffer.toString('base64')}`
}

describe('booking page branding API (BKL-006)', () => {
  it('requires authentication', async () => {
    authenticate.mockResolvedValue(null)
    expect((await GET(new Request('https://scholarcal.com/api/booking-links/branding'))).status).toBe(401)
    expect((await put({ background_color: '#112233' })).status).toBe(401)
  })

  it('TC-BKL-06: free users see canCustomize=false and cannot save', async () => {
    tier.value = 'free'
    const body = await (await GET(new Request('https://scholarcal.com/api/booking-links/branding'))).json()
    expect(body.canCustomize).toBe(false)
    expect(body.planLabel).toBe('Plus')
    const response = await put({ background_color: '#112233' })
    expect(response.status).toBe(403)
    expect((await response.json()).code).toBe('UPGRADE_REQUIRED')
    expect(query.upsert).not.toHaveBeenCalled()
  })

  it('TC-BKL-06: fails closed when the tier lookup fails', async () => {
    tier.value = new Error('BILLING_LOOKUP_FAILED')
    expect((await put({ background_color: '#112233' })).status).toBe(503)
    expect(query.upsert).not.toHaveBeenCalled()
  })

  it('TC-BKL-06: the top tier uploads a logo, stored as a re-encoded, resized WebP for this user only', async () => {
    const response = await put({ logo: await png(2000, 1000) })
    expect(response.status).toBe(200)
    const row = query.upsert.mock.calls[0][0]
    expect(query.upsert.mock.calls[0][1]).toEqual({ onConflict: 'user_id' })
    expect(row.user_id).toBe(USER_ID)
    expect(row.logo_data).toMatch(/^data:image\/webp;base64,/)
    const meta = await sharp(Buffer.from(row.logo_data.split(',')[1], 'base64')).metadata()
    expect(meta.format).toBe('webp')
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(512)
    expect(row).not.toHaveProperty('background_data')
  })

  it.each([
    ['SVG', `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`],
    ['GIF', 'data:image/gif;base64,R0lGODlhAQABAAAAACw='],
    ['mislabelled bytes', `data:image/png;base64,${Buffer.from('not really an image').toString('base64')}`],
  ])('TC-BKL-06: rejects %s images', async (_label, data) => {
    expect((await put({ logo: data })).status).toBe(400)
    expect(query.upsert).not.toHaveBeenCalled()
  })

  it('TC-BKL-06: enforces the size limits', async () => {
    const big = `data:image/png;base64,${Buffer.alloc(1_100_000, 1).toString('base64')}`
    expect((await put({ logo: big })).status).toBe(413)
    expect((await put('x'.repeat(4_300_000))).status).toBe(413)
    expect(query.upsert).not.toHaveBeenCalled()
  })

  it('TC-BKL-06: validates the background colour and clears fields with null', async () => {
    expect((await put({ background_color: 'red; background:url(x)' })).status).toBe(400)
    expect((await put({ background_color: '#AABBCC', background_image: null })).status).toBe(200)
    expect(query.upsert.mock.calls[0][0]).toMatchObject({ background_color: '#aabbcc', background_data: null })
  })
})
