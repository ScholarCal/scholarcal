import { beforeEach, describe, expect, it, vi } from 'vitest'

const authenticate = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticate }))

import { GET } from './route'

const USER_ID = '00000000-0000-4000-8000-000000000001'
const WEBP = `data:image/webp;base64,${Buffer.from('RIFFxxxxWEBP').toString('base64')}`
let query: any
let from: any
beforeEach(() => {
  query = { select: vi.fn(() => query), eq: vi.fn(() => query), maybeSingle: vi.fn(async () => ({ data: { logo_data: WEBP, background_data: null }, error: null })) }
  from = vi.fn(() => query)
  authenticate.mockResolvedValue({ user: { id: USER_ID }, supabase: { from } })
})
const get = (asset: string) => GET(new Request(`https://scholarcal.com/api/booking-links/branding/${asset}`), { params: Promise.resolve({ asset }) })

describe('owner booking-page branding thumbnails (BKL-007)', () => {
  it('TC-BKL-07-06: requires authentication', async () => {
    authenticate.mockResolvedValue(null)
    expect((await get('logo')).status).toBe(401)
  })

  it('TC-BKL-07-06: serves the caller\'s own image, filtered by their user id', async () => {
    const response = await get('logo')
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/webp')
    expect(response.headers.get('Cache-Control')).toContain('private')
    expect(from).toHaveBeenCalledWith('booking_page_branding')
    expect(query.select).toHaveBeenCalledWith('logo_data')
    expect(query.eq).toHaveBeenCalledWith('user_id', USER_ID)
  })

  it('TC-BKL-07-06: 404 for a missing image or an unknown asset', async () => {
    expect((await get('background')).status).toBe(404)
    expect((await get('logo_data')).status).toBe(404)
  })
})
