import { beforeEach, describe, expect, it, vi } from 'vitest'

const validateKey = vi.hoisted(() => vi.fn())
const requireScope = vi.hoisted(() => vi.fn())
const getAccessibleEventForUser = vi.hoisted(() => vi.fn())
const getSharedCalendarAccess = vi.hoisted(() => vi.fn())
const appPatch = vi.hoisted(() => vi.fn())
const appDelete = vi.hoisted(() => vi.fn())
const forwardedBodies: unknown[] = []

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: vi.fn() }) }))
vi.mock('@/lib/auth/apiKey', () => ({ validateApiKeyFromHeader: validateKey, requireScope }))
vi.mock('@/lib/sharedCalendars/access', () => ({
  getAccessibleEventForUser,
  getSharedCalendarAccess,
  listAccessibleSharedCalendars: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/app/api/events/route', () => ({ PATCH: appPatch, DELETE: appDelete }))

import { DELETE, GET, PATCH } from './route'

const EVENT_ID = '11111111-1111-1111-1111-111111111111'
const BUSINESS_ID = '33333333-3333-3333-3333-333333333333'
const KEY = 'Bearer sc-test-key'
const params = (eventId = EVENT_ID) => ({ params: Promise.resolve({ eventId }) })
const url = (suffix = '') => `https://scholarcal.com/api/public/v1/events/${EVENT_ID}${suffix}`
const patchReq = (body: unknown) => new Request(url(), {
  method: 'PATCH',
  headers: { Authorization: KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const ownedEvent = {
  id: EVENT_ID,
  user_id: 'user-1',
  title: 'Outreach',
  start_time: '2026-07-15T23:00:00.000Z',
  end_time: '2026-07-16T01:00:00.000Z',
  status: 'confirmed',
  shared_calendar_id: null,
  version: 3,
}

beforeEach(() => {
  vi.clearAllMocks()
  forwardedBodies.length = 0
  validateKey.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read', 'agent:write'] })
  requireScope.mockReturnValue(true)
  getAccessibleEventForUser.mockResolvedValue({ event: ownedEvent, role: null, canRead: true, canWrite: true })
  getSharedCalendarAccess.mockResolvedValue(null)
  appPatch.mockImplementation(async (request: Request) => {
    const body = await request.json()
    forwardedBodies.push(body)
    return Response.json({
      success: true,
      data: { ...ownedEvent, ...body, version: 4 },
      receipt: { operation_id: body.command_id ?? 'generated', state: 'committed' },
      message: 'Updated',
    })
  })
  appDelete.mockResolvedValue(Response.json({
    success: true,
    data: { ...ownedEvent, status: 'canceled', version: 4 },
    receipt: { state: 'committed' },
    message: 'Canceled',
  }))
})

describe('GET /api/public/v1/events/[eventId]', () => {
  it('returns the owner-scoped event view', async () => {
    const res = await GET(new Request(url(), { headers: { Authorization: KEY } }), params())
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ id: EVENT_ID, calendar_id: 'personal', version: 3 })
  })

  it('someone else\'s event is 404, not 403', async () => {
    getAccessibleEventForUser.mockResolvedValue({ event: { ...ownedEvent, user_id: 'user-2' }, role: null, canRead: false, canWrite: false })
    const res = await GET(new Request(url(), { headers: { Authorization: KEY } }), params())
    expect(res.status).toBe(404)
  })
})

describe('PATCH /api/public/v1/events/[eventId]', () => {
  it('401 on a bad key, 403 without agent:write, 400 on a bad id', async () => {
    validateKey.mockResolvedValueOnce(null)
    expect((await PATCH(patchReq({ title: 'x' }), params())).status).toBe(401)
    requireScope.mockReturnValueOnce(false)
    expect((await PATCH(patchReq({ title: 'x' }), params())).status).toBe(403)
    expect((await PATCH(patchReq({ title: 'x' }), params('nope'))).status).toBe(400)
    expect(appPatch).not.toHaveBeenCalled()
  })

  it('400 on an empty or unknown-field body', async () => {
    expect((await PATCH(patchReq({}), params())).status).toBe(400)
    expect((await PATCH(patchReq({ user_id: 'user-2' }), params())).status).toBe(400)
    expect(appPatch).not.toHaveBeenCalled()
  })

  it('moves/retimes through the canonical /api/events PATCH with the same key', async () => {
    const res = await PATCH(patchReq({
      start_time: '2026-07-16T23:00:00.000Z',
      end_time: '2026-07-17T01:00:00.000Z',
      force: true,
      idempotency_key: '55555555-5555-5555-5555-555555555555',
    }), params())
    expect(res.status).toBe(200)
    const forwarded = appPatch.mock.calls[0][0] as Request
    expect(forwarded.headers.get('authorization')).toBe(KEY)
    expect(forwardedBodies[0]).toEqual({
      id: EVENT_ID,
      start_time: '2026-07-16T23:00:00.000Z',
      end_time: '2026-07-17T01:00:00.000Z',
      availability_override: true,
      command_id: '55555555-5555-5555-5555-555555555555',
    })
    const body = await res.json()
    expect(body.data).toMatchObject({ id: EVENT_ID, start_time: '2026-07-16T23:00:00.000Z', version: 4 })
    expect(body.receipt.operation_id).toBe('55555555-5555-5555-5555-555555555555')
  })

  it('a non-owner\'s event is 404 and never reaches the update', async () => {
    getAccessibleEventForUser.mockResolvedValue({ event: null, role: null, canRead: false, canWrite: false })
    expect((await PATCH(patchReq({ title: 'Hijack' }), params())).status).toBe(404)
    expect(appPatch).not.toHaveBeenCalled()
  })

  it('a viewer on a shared calendar is 403', async () => {
    getAccessibleEventForUser.mockResolvedValue({ event: { ...ownedEvent, shared_calendar_id: BUSINESS_ID, user_id: 'user-2' }, role: 'viewer', canRead: true, canWrite: false })
    expect((await PATCH(patchReq({ title: 'x' }), params())).status).toBe(403)
    expect(appPatch).not.toHaveBeenCalled()
  })

  it('calendar_id moves the event to an owned calendar; an inaccessible one is 404', async () => {
    expect((await PATCH(patchReq({ calendar_id: BUSINESS_ID }), params())).status).toBe(404)
    getSharedCalendarAccess.mockResolvedValue({ id: BUSINESS_ID, name: 'Business', role: 'owner', color: null, description: null })
    const res = await PATCH(patchReq({ calendar_id: BUSINESS_ID }), params())
    expect(res.status).toBe(200)
    expect(forwardedBodies[0]).toMatchObject({ shared_calendar_id: BUSINESS_ID })
    expect((await res.json()).data.calendar_id).toBe(BUSINESS_ID)
  })

  it('an editor cannot move a collaborator\'s event between calendars', async () => {
    getAccessibleEventForUser.mockResolvedValue({ event: { ...ownedEvent, shared_calendar_id: BUSINESS_ID, user_id: 'user-2' }, role: 'editor', canRead: true, canWrite: true })
    const res = await PATCH(patchReq({ calendar_id: 'personal' }), params())
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('EVENT_MOVE_FORBIDDEN')
  })

  it('passes canonical conflict responses through (409 SCHEDULE_CONFLICT)', async () => {
    appPatch.mockResolvedValue(Response.json({ code: 'SCHEDULE_CONFLICT', error: 'conflict', conflicts: [{ id: 'x' }] }, { status: 409 }))
    const res = await PATCH(patchReq({ start_time: '2026-07-16T23:00:00.000Z', end_time: '2026-07-17T01:00:00.000Z' }), params())
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('SCHEDULE_CONFLICT')
  })
})

describe('DELETE /api/public/v1/events/[eventId]', () => {
  const del = (suffix = '') => new Request(url(suffix), { method: 'DELETE', headers: { Authorization: KEY } })

  it('403 without agent:write', async () => {
    requireScope.mockReturnValue(false)
    expect((await DELETE(del(), params())).status).toBe(403)
    expect(appDelete).not.toHaveBeenCalled()
  })

  it('cancels through the canonical DELETE and returns the canceled event', async () => {
    const res = await DELETE(del('?idempotency_key=66666666-6666-6666-6666-666666666666'), params())
    expect(res.status).toBe(200)
    const forwarded = appDelete.mock.calls[0][0] as Request
    const forwardedUrl = new URL(forwarded.url)
    expect(forwardedUrl.pathname).toBe('/api/events')
    expect(forwardedUrl.searchParams.get('id')).toBe(EVENT_ID)
    expect(forwardedUrl.searchParams.get('command_id')).toBe('66666666-6666-6666-6666-666666666666')
    expect((await res.json()).data).toMatchObject({ id: EVENT_ID, status: 'canceled' })
  })

  it('another user\'s event is 404 and is never canceled', async () => {
    getAccessibleEventForUser.mockResolvedValue({ event: { ...ownedEvent, user_id: 'user-2' }, role: null, canRead: false, canWrite: false })
    expect((await DELETE(del(), params())).status).toBe(404)
    expect(appDelete).not.toHaveBeenCalled()
  })

  it('400 on a non-UUID idempotency_key', async () => {
    expect((await DELETE(del('?idempotency_key=abc'), params())).status).toBe(400)
  })
})
