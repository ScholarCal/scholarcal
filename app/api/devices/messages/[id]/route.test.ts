import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ session: null as any, get: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: async () => state.session }))
vi.mock('@/lib/devices/supabaseDeviceStores', () => ({ createDeviceMessenger: () => ({ get: state.get }) }))

import { GET } from './route'

const JOB = '33333333-3333-4333-8333-000000000001'
const read = () => GET(new Request(`https://scholarcal.com/api/devices/messages/${JOB}`), { params: Promise.resolve({ id: JOB }) })

beforeEach(() => { state.session = null; state.get.mockReset() })

describe('DEV-041 the job result route', () => {
  it('TC-DEV-041-API-01: needs the owner\'s own session and reads only the owner\'s messages', async () => {
    expect((await read()).status).toBe(401)
    expect(state.get).not.toHaveBeenCalled()
    state.session = { user: { id: 'owner-1' }, authMode: 'bearer' }
    state.get.mockResolvedValue({ ok: true, value: { id: JOB, status: 'answered', reply: 'done' } })
    const response = await read()
    expect(response.status).toBe(200)
    expect((await response.json()).message).toMatchObject({ id: JOB, status: 'answered' })
    expect(state.get).toHaveBeenCalledWith('owner-1', JOB, expect.any(Date))
  })

  it('TC-DEV-041-API-02: another owner\'s job is a 404', async () => {
    state.session = { user: { id: 'owner-2' }, authMode: 'bearer' }
    state.get.mockResolvedValue({ ok: false, status: 404, error: 'NOT_FOUND', message: 'No such message.' })
    expect((await read()).status).toBe(404)
  })
})
