import { beforeEach, describe, expect, it, vi } from 'vitest'

const { validate, list } = vi.hoisted(() => ({ validate: vi.fn(), list: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/auth/apiKey', async (original) => ({ ...(await original<typeof import('@/lib/auth/apiKey')>()), validateApiKeyFromHeader: validate }))
vi.mock('@/lib/devices/supabaseDeviceStores', () => ({ createDeviceRegistry: () => ({ list }) }))

import { GET } from './route'

const request = (headers: Record<string, string> = {}) => new Request('https://scholarcal.com/api/public/v1/devices', { headers: { authorization: 'Bearer sc-x', ...headers } })

beforeEach(() => {
  vi.clearAllMocks()
  validate.mockResolvedValue({ userId: 'owner-1', scopes: ['agent:read'], keyId: 'key-mac' })
  list.mockResolvedValue([
    { id: 'd1', name: 'MacBook Air', platform: 'macos', online: true, last_seen_at: '2026-11-21T22:00:00Z', runtimes: ['claude-code'], this_device: true, added_at: '2026-11-21T21:00:00Z' },
    { id: 'd2', name: 'Legion', platform: 'windows', online: false, last_seen_at: null, runtimes: [], this_device: false, added_at: '2026-11-21T21:00:00Z' },
  ])
})

describe('GET /api/public/v1/devices (DEV-024)', () => {
  it('TC-DEV-024-API-01: lists the owner\'s machines scoped by the key\'s owner, marking this machine', async () => {
    const response = await GET(request({ 'x-scholarcal-conversation': 'codex-9b1e0a' }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(list).toHaveBeenCalledWith('owner-1', expect.any(Date), 'key-mac')
    expect(body).toMatchObject({ online: 1, conversation_label: 'codex-9b1e0a' })
    expect(body.devices.map((d: { name: string }) => d.name)).toEqual(['MacBook Air', 'Legion'])
    expect(response.headers.get('cache-control')).toContain('no-store')
  })

  it('TC-DEV-024-API-02: 401 without a key, 403 without agent:read, 503 when the store fails, a hint when empty', async () => {
    validate.mockResolvedValueOnce(null)
    expect((await GET(request())).status).toBe(401)
    validate.mockResolvedValueOnce({ userId: 'owner-1', scopes: ['agent:write'] })
    expect((await GET(request())).status).toBe(403)
    list.mockRejectedValueOnce(new Error('down'))
    expect((await GET(request())).status).toBe(503)
    list.mockResolvedValueOnce([])
    const empty = await (await GET(request({ 'x-scholarcal-conversation': 'not a label!' }))).json()
    expect(empty.hint).toMatch(/Add this computer/)
    expect(empty).not.toHaveProperty('conversation_label')
  })
})
