import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './route'
import { DELETE, PATCH } from './[noteId]/route'
import { POST as publicCreate } from '../public/v1/notes/route'
import { PATCH as publicPatch } from '../public/v1/notes/[noteId]/route'

const { admin, from, validate } = vi.hoisted(() => {
  const from = vi.fn()
  return {
    from,
    validate: vi.fn(),
    admin: { from, auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id } } }) } } },
  }
})
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => admin }))
vi.mock('@/lib/auth/apiKey', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/auth/apiKey')>(),
  validateApiKeyFromHeader: validate,
}))

const owner = 'owner-1'
const noteId = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ noteId }) }
const note = { id: noteId, user_id: owner, version: 1, title: 'Exam', archived_at: null }

const request = (body: unknown = {}, method = 'POST') => new Request('http://localhost/api/notes', {
  method,
  headers: { Authorization: 'Bearer sc-test', 'Content-Type': 'application/json' },
  ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CREDITS_LIVE', 'false')
  validate.mockResolvedValue({ userId: owner, keyId: 'key-1', scopes: ['agent:write'] })
})
afterEach(() => vi.unstubAllEnvs())

describe('API-015 agent note writes', () => {
  it('rejects read keys for writes and keeps internal GET and DELETE session-only', async () => {
    validate.mockResolvedValueOnce({ userId: owner, scopes: ['agent:read'] })
    expect((await POST(request())).status).toBe(401)
    validate.mockResolvedValueOnce({ userId: owner, scopes: ['agent:read'] })
    expect((await PATCH(request({}, 'PATCH'), params)).status).toBe(401)
    validate.mockResolvedValueOnce({ userId: owner, scopes: ['agent:read'] })
    expect((await publicCreate(request())).status).toBe(403)
    expect((await GET(request({}, 'GET'))).status).toBe(401)
    expect((await DELETE(request({}, 'DELETE'), params)).status).toBe(401)
    expect(from).not.toHaveBeenCalled()
  })

  it('creates markdown on behalf of the authenticated key owner through both routes', async () => {
    const insert = vi.fn((row) => ({
      select: () => ({ single: async () => ({ data: { ...row, id: noteId } }) }),
    }))
    from.mockReturnValue({ insert })
    const input = { title: 'Exam', markdown: '# Review', course_name: 'CS', tags: ['exam'], is_pinned: true }
    for (const handler of [POST, publicCreate]) {
      const response = await handler(request(input))
      expect(response.status).toBe(201)
      expect((await response.json()).note).toMatchObject({ user_id: owner, content_markdown: '# Review' })
    }
    expect(from).toHaveBeenCalledWith('notes')
    expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({
      user_id: owner, title: 'Exam', course_name: 'CS', tags: ['exam'], is_pinned: true,
    }))
    const forged = await POST(request({ ...input, user_id: 'other-user' }))
    expect(forged.status).toBe(400)
    expect(insert).toHaveBeenCalledTimes(2)
  })

  it('filters both the version read and update by owner and rejects a foreign note', async () => {
    const eq = vi.fn().mockReturnThis()
    const result = vi.fn().mockResolvedValueOnce({ data: note })
      .mockResolvedValueOnce({ data: { ...note, version: 2, title: 'Revised' } })
      .mockResolvedValueOnce({ data: null })
      // ORG-007: a non-author PATCH then checks for an edit share; none here.
      .mockResolvedValueOnce({ data: null })
    const query = { select: vi.fn().mockReturnThis(), eq, is: vi.fn().mockReturnThis(), maybeSingle: result }
    const update = vi.fn(() => query)
    from.mockReturnValue({ ...query, update })
    const response = await publicPatch(request({ expected_version: 1, title: 'Revised' }, 'PATCH'), params)
    expect(response.status).toBe(200)
    expect(response.headers.get('ETag')).toBe('"note-2"')
    expect(eq.mock.calls.filter(([field]) => field === 'user_id')).toEqual([['user_id', owner], ['user_id', owner]])
    const foreign = await PATCH(request({ expected_version: 1, title: 'Other' }, 'PATCH'), params)
    expect(foreign.status).toBe(404)
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('enforces the live owner/key policy and fails closed without a database write', async () => {
    vi.stubEnv('CREDITS_LIVE', 'true')
    vi.stubEnv('CREDITS_LIVE_USER_IDS', owner)
    const maybeSingle = vi.fn().mockResolvedValueOnce({ data: { allow_writes: false } })
      .mockResolvedValueOnce({ error: { message: 'database unavailable' } })
      .mockResolvedValueOnce({ data: { allow_writes: true } })
    const policy = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), maybeSingle }
    const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: note }) }) }))
    from.mockImplementation((table) => table === 'credit_agent_policies' ? policy : { insert })
    const forbidden = await POST(request())
    expect(forbidden.status).toBe(403)
    expect((await forbidden.json()).code).toBe('AGENT_WRITE_FORBIDDEN')
    expect((await publicCreate(request())).status).toBe(503)
    expect(insert).not.toHaveBeenCalled()
    expect(policy.eq).toHaveBeenCalledWith('key_id', 'key-1')
    expect(policy.eq).toHaveBeenCalledWith('api_keys.user_id', owner)
    expect((await POST(request())).status).toBe(201)
    expect(insert).toHaveBeenCalledTimes(1)
  })
})
