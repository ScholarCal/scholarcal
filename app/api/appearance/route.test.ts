import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
const authenticate = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: authenticate }))
import { GET, PATCH, PUT } from './route'
const USER_ID = '00000000-0000-4000-8000-000000000001'
let query: any
beforeEach(() => {
  query = { select: vi.fn(() => query), eq: vi.fn(() => query), upsert: vi.fn(() => query), maybeSingle: vi.fn(async () => ({ data: null, error: null })), single: vi.fn(async () => ({ data: { background: { type: 'preset', preset: 'forest' }, updated_at: 'v1' }, error: null })) }
  authenticate.mockResolvedValue({ user: { id: USER_ID }, supabase: { from: vi.fn(() => query) } })
})
const put = (body: unknown) => PUT(new Request('https://scholarcal.com/api/appearance', { method: 'PUT', body: JSON.stringify(body) }))
describe('account appearance', () => {
  it('requires authentication for reads and writes', async () => {
    authenticate.mockResolvedValue(null)
    expect((await GET(new Request('https://scholarcal.com/api/appearance'))).status).toBe(401)
    expect((await put({ type: 'preset', preset: 'forest' })).status).toBe(401)
  })
  it('scopes reads and writes to the authenticated user', async () => {
    const response = await GET(new Request('https://scholarcal.com/api/appearance'))
    expect(query.eq).toHaveBeenCalledWith('user_id', USER_ID)
    expect((await response.json()).background).toEqual({ type: 'preset', preset: 'default' })
    expect((await put({ type: 'preset', preset: 'forest' })).status).toBe(200)
    expect(query.upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER_ID, background: { type: 'preset', preset: 'forest' } }), { onConflict: 'user_id' })
  })
  it('does not return image bytes when the client already has the current version', async () => {
    query.maybeSingle.mockResolvedValue({ data: { background: { type: 'custom', data: 'large-image' }, updated_at: 'v1' }, error: null })
    const response = await GET(new Request('https://scholarcal.com/api/appearance?version=v1'))
    expect(await response.json()).toEqual({ unchanged: true, version: 'v1' })
    expect(query.select.mock.calls).toEqual([['updated_at']])
    expect(query.eq).toHaveBeenCalledWith('user_id', USER_ID)
  })
  it('ACC-OPS-002: reads the current payload only after a version mismatch', async () => {
    query.maybeSingle
      .mockResolvedValueOnce({ data: { updated_at: 'v2' }, error: null })
      .mockResolvedValueOnce({ data: { background: { type: 'preset', preset: 'lake' }, show_in_apps: false, updated_at: 'v3' }, error: null })
    const response = await GET(new Request('https://scholarcal.com/api/appearance?version=v1'))
    expect(await response.json()).toEqual({ background: { type: 'preset', preset: 'lake' }, show_in_apps: false, version: 'v3' })
    expect(query.select.mock.calls).toEqual([['updated_at'], ['background,show_in_apps,updated_at']])
    expect(query.eq.mock.calls).toEqual([['user_id', USER_ID], ['user_id', USER_ID]])
  })
  it('ACC-OPS-002: skips the metadata read on initial load', async () => {
    await GET(new Request('https://scholarcal.com/api/appearance'))
    expect(query.select.mock.calls).toEqual([['background,show_in_apps,updated_at']])
  })
  it('ACC-OPS-002: an unchanged default needs no image read', async () => {
    const response = await GET(new Request('https://scholarcal.com/api/appearance?version=default'))
    expect(await response.json()).toEqual({ unchanged: true, version: 'default' })
    expect(query.select.mock.calls).toEqual([['updated_at']])
  })
  it('ACC-OPS-002: propagates errors from either read without claiming unchanged', async () => {
    query.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } })
    expect((await GET(new Request('https://scholarcal.com/api/appearance?version=v1'))).status).toBe(503)
    query.maybeSingle
      .mockResolvedValueOnce({ data: { updated_at: 'v2' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } })
    expect((await GET(new Request('https://scholarcal.com/api/appearance?version=v1'))).status).toBe(503)
  })
  it('rejects foreign user ids, remote URLs, SVG, and invalid image data', async () => {
    for (const value of [
      { type: 'preset', preset: 'forest', user_id: 'other' },
      { type: 'preset', preset: 'unknown' },
      { type: 'custom', data: 'https://attacker.test/image' },
      { type: 'custom', data: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { type: 'custom', data: 'data:image/webp;base64,YmFk' },
    ]) expect((await put(value)).status).toBe(400)
    expect(query.upsert).not.toHaveBeenCalled()
  })
  it('re-encodes and bounds custom uploads before storage', async () => {
    const image = await sharp({ create: { width: 2000, height: 10, channels: 3, background: '#112233' } }).webp().toBuffer()
    expect((await put({ type: 'custom', data: `data:image/webp;base64,${image.toString('base64')}` })).status).toBe(200)
    const stored = query.upsert.mock.calls[0][0].background.data
    const metadata = await sharp(Buffer.from(stored.split(',')[1], 'base64')).metadata()
    expect(metadata.width).toBe(1600)
    expect(metadata.exif).toBeUndefined()
  })
  it('reports storage failures without silently claiming a successful sync', async () => {
    query.single.mockResolvedValue({ data: null, error: { message: 'table absent' } })
    expect((await put({ type: 'preset', preset: 'forest' })).status).toBe(503)
  })
  it('TC-APP-04: reports carry-over as on for accounts that never chose', async () => {
    const body = await (await GET(new Request('https://scholarcal.com/api/appearance'))).json()
    expect(body.show_in_apps).toBe(true)
  })
  it('TC-APP-05: saves the carry-over switch for the signed-in user only', async () => {
    query.single.mockResolvedValue({ data: { background: { type: 'preset', preset: 'lake' }, show_in_apps: false, updated_at: 'v2' }, error: null })
    const patch = (body: unknown) => PATCH(new Request('https://scholarcal.com/api/appearance', { method: 'PATCH', body: JSON.stringify(body) }))
    const response = await patch({ show_in_apps: false })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ show_in_apps: false, version: 'v2' })
    expect(query.upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER_ID, show_in_apps: false }), { onConflict: 'user_id' })
    for (const bad of [{}, { show_in_apps: 'no' }, { show_in_apps: true, user_id: 'other' }]) {
      expect((await patch(bad)).status).toBe(400)
    }
  })
})
