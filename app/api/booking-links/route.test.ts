import { beforeEach, describe, expect, it, vi } from 'vitest'

const authenticate = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticate }))

import { DELETE } from './route'

const USER_ID = '00000000-0000-4000-8000-000000000001'
const LINK_ID = '00000000-0000-4000-8000-0000000000aa'
let query: any
let found: unknown
beforeEach(() => {
  found = { id: LINK_ID }
  query = { update: vi.fn(() => query), eq: vi.fn(() => query), select: vi.fn(() => query), maybeSingle: vi.fn(async () => ({ data: found, error: null })) }
  authenticate.mockResolvedValue({ user: { id: USER_ID }, supabase: { from: vi.fn(() => query) } })
})
const del = (id?: string) => DELETE(new Request(`https://scholarcal.com/api/booking-links${id ? `?id=${id}` : ''}`, { method: 'DELETE' }))

describe('delete booking link (BKL-008)', () => {
  it('TC-BKL-08-01: requires authentication', async () => {
    authenticate.mockResolvedValue(null)
    expect((await del(LINK_ID)).status).toBe(401)
  })
  it('TC-BKL-08-02: turns off only the caller\'s own link', async () => {
    const response = await del(LINK_ID)
    expect(response.status).toBe(200)
    expect(query.update).toHaveBeenCalledWith({ is_active: false })
    expect(query.eq).toHaveBeenCalledWith('id', LINK_ID)
    expect(query.eq).toHaveBeenCalledWith('owner_user_id', USER_ID)
  })
  it('TC-BKL-08-03: rejects a missing or malformed id and 404s another user\'s link', async () => {
    expect((await del()).status).toBe(400)
    expect((await del('nope')).status).toBe(400)
    found = null
    expect((await del(LINK_ID)).status).toBe(404)
  })
})
