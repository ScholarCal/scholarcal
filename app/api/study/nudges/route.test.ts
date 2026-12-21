import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockSave = vi.fn()
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args) }))
vi.mock('@/lib/study/studyDeck', () => ({
  getNudgePreferences: vi.fn(async () => ({ enabled: true, slots: ['10:00', '19:00'] })),
  saveNudgePreferences: (...args: unknown[]) => mockSave(...args),
}))

import { GET, PATCH } from './route'

const patch = (body: unknown) => PATCH(new Request('https://scholarcal.com/api/study/nudges', { method: 'PATCH', body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateRequest.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
  mockSave.mockImplementation(async (_db, _user, value) => ({ enabled: true, slots: ['10:00', '19:00'], ...value }))
})

describe('/api/study/nudges (STD-004)', () => {
  it('TC-STD-API-06 reads and saves the caller\'s settings', async () => {
    expect(await (await GET(new Request('https://scholarcal.com/api/study/nudges'))).json()).toMatchObject({ preferences: { enabled: true } })
    const response = await patch({ enabled: false })
    expect(response.status).toBe(200)
    expect(mockSave).toHaveBeenCalledWith({}, 'user-1', { enabled: false })
  })

  it('TC-STD-API-07 rejects bad times, too many slots and empty updates', async () => {
    expect((await patch({ slots: ['25:00'] })).status).toBe(400)
    expect((await patch({ slots: ['01:00', '02:00', '03:00', '04:00', '05:00'] })).status).toBe(400)
    expect((await patch({})).status).toBe(400)
    expect((await patch({ slots: ['10:10', '10:20'] })).status).toBe(400)
    expect((await patch({ slots: ['23:30', '00:10'] })).status).toBe(400)
    mockAuthenticateRequest.mockResolvedValue(null)
    expect((await patch({ enabled: true })).status).toBe(401)
  })
})
