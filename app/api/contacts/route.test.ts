import { describe, expect, it, vi, beforeEach } from 'vitest'

// Mock the supabase/server module
const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockRpc = vi.fn()
const mockSupabase = {
  auth: { getUser: mockGetUser },
  from: mockFrom,
  rpc: mockRpc,
}
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))

// Mock the service-role admin client used only by the lookup_email path
const mockAdminRpc = vi.fn()
const mockAdminClient = { rpc: mockAdminRpc }
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockAdminClient,
}))
const mockEnqueueNotification = vi.fn()
vi.mock('@/lib/notifications/contactNotifications', () => ({
  enqueueContactNotification: (...args: unknown[]) => mockEnqueueNotification(...args),
}))

import { GET, POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockRpc.mockResolvedValue({ data: true, error: null })
  mockAdminRpc.mockResolvedValue({ data: null, error: null })
  mockEnqueueNotification.mockResolvedValue(undefined)
})

describe('GET /api/contacts', () => {
  it('TC-CT-11: returns 401 if not authenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Not authenticated' } })
    const req = new Request('http://localhost/api/contacts')
    const res = await GET(req)
    expect(res.status).toBe(401)
  })

  it('TC-CT-12: returns contacts list', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const contacts = [{ id: 'c1', name: 'Alice', email: 'alice@ex.com' }]
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      ilike: vi.fn(() => chain),
      then: (resolve: any) => Promise.resolve({ data: contacts, error: null }).then(resolve),
    }
    mockFrom.mockReturnValue(chain)

    const req = new Request('http://localhost/api/contacts')
    const res = await GET(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.contacts).toHaveLength(1)
    expect(body.contacts[0].name).toBe('Alice')
  })

  it('TC-CT-13: supports search query', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      ilike: vi.fn(() => chain),
      then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
    }
    mockFrom.mockReturnValue(chain)

    const req = new Request('http://localhost/api/contacts?q=bob')
    const res = await GET(req)
    expect(res.status).toBe(200)
    expect(chain.ilike).toHaveBeenCalledWith('name', '%bob%')
  })

  it('TC-CT-19: reveals registration status for a complete, registered address', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc19' } }, error: null })
    mockAdminRpc.mockResolvedValue({ data: 'other-user-id', error: null })

    const req = new Request('http://localhost/api/contacts?lookup_email=someone@example.com')
    const res = await GET(req)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ email: 'someone@example.com', is_scholarcal_user: true })
    expect(mockAdminRpc).toHaveBeenCalledWith('get_supabase_user_id_by_email', { p_email: 'someone@example.com' })
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).toHaveBeenCalledWith('consume_contact_lookup_budget')
  })

  it('TC-CT-20: reveals registration status for a complete, unregistered address', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc20' } }, error: null })
    mockAdminRpc.mockResolvedValue({ data: null, error: null })

    const req = new Request('http://localhost/api/contacts?lookup_email=nobody@example.com')
    const res = await GET(req)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ email: 'nobody@example.com', is_scholarcal_user: false })
  })

  it('TC-CT-21: rejects a malformed/partial email without calling the registration check', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc21' } }, error: null })
    const req = new Request('http://localhost/api/contacts?lookup_email=not-an-email')
    const res = await GET(req)
    expect(res.status).toBe(400)
    expect(mockAdminRpc).not.toHaveBeenCalled()
  })

  it('TC-CT-22: requires authentication before running the lookup', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Not authenticated' } })
    const req = new Request('http://localhost/api/contacts?lookup_email=someone@example.com')
    const res = await GET(req)
    expect(res.status).toBe(401)
    expect(mockAdminRpc).not.toHaveBeenCalled()
  })

  it('TC-CT-23: rate-limits repeated lookups for the same user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc23' } }, error: null })
    let calls = 0
    mockRpc.mockImplementation(async () => ({ data: ++calls <= 8, error: null }))
    for (let i = 0; i < 8; i++) {
      const res = await GET(new Request('http://localhost/api/contacts?lookup_email=someone@example.com'))
      expect(res.status).toBe(200)
    }
    const throttled = await GET(new Request('http://localhost/api/contacts?lookup_email=someone@example.com'))
    expect(throttled.status).toBe(429)
    expect(mockAdminRpc).toHaveBeenCalledTimes(8)
  })

  it('TC-CT-24: rate limit is scoped independently per user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc24-a' } }, error: null })
    mockRpc.mockResolvedValueOnce({ data: false, error: null })
    const blocked = await GET(new Request('http://localhost/api/contacts?lookup_email=someone@example.com'))
    expect(blocked.status).toBe(429)
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc24-b' } }, error: null })
    mockRpc.mockResolvedValueOnce({ data: true, error: null })
    const res = await GET(new Request('http://localhost/api/contacts?lookup_email=someone@example.com'))
    expect(res.status).toBe(200)
  })

  it('TC-CT-25: fails closed when the deployment-wide limiter is unavailable', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc25' } }, error: null })
    mockRpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function missing' } })
    const res = await GET(new Request('http://localhost/api/contacts?lookup_email=someone@example.com'))
    expect(res.status).toBe(503)
    expect(mockAdminRpc).not.toHaveBeenCalled()
  })

  it('TC-CT-26: fails closed instead of returning a false negative when registration lookup is unavailable', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'lookup-tc26' } }, error: null })
    mockAdminRpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function missing' } })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(new Request('http://localhost/api/contacts?lookup_email=someone@example.com'))
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ code: 'CONTACT_LOOKUP_UNAVAILABLE' })
    error.mockRestore()
  })
})

describe('POST /api/contacts', () => {
  it('TC-CT-14: creates a contact', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const contact = { id: 'c1', name: 'Bob', email: 'bob@ex.com' }
    mockFrom.mockReturnValue({
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(() => Promise.resolve({ data: contact, error: null })),
        })),
      })),
    })

    const req = new Request('http://localhost/api/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bob', email: 'bob@ex.com' }),
    })
    const res = await POST(req)
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.contact.name).toBe('Bob')
    expect(body.connection_request).toBe('queued_if_registered')
    expect(mockRpc).toHaveBeenCalledWith('queue_contact_connection_request', { p_contact_id: 'c1' })
  })

  it('TC-CT-14b: includes contact-registration status when the queue function returns it', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'u1', email: 'alice@example.com', user_metadata: { full_name: 'Alice' } } },
      error: null,
    })
    const contact = { id: 'c1', name: 'Bob', email: 'bob@ex.com' }
    const contactInsert = {
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(() => Promise.resolve({ data: contact, error: null })),
        })),
      })),
    }
    const requestLookup: any = {}
    for (const method of ['select', 'eq', 'order', 'limit']) {
      requestLookup[method] = vi.fn(() => requestLookup)
    }
    requestLookup.maybeSingle = vi.fn().mockResolvedValue({
      data: { id: 'request-1', recipient_user_id: 'user-2', requester_name: 'Alice' },
      error: null,
    })
    mockFrom.mockImplementation((table: string) => (
      table === 'contacts' ? contactInsert : requestLookup
    ))
    mockRpc.mockResolvedValue({
      data: { registered: true, queued: true, already_connected: false, already_pending: false },
      error: null,
    })

    const res = await POST(new Request('http://localhost/api/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bob', email: 'bob@ex.com' }),
    }))
    const body = await res.json()
    expect(body.connection_request_status).toEqual({
      registered: true,
      queued: true,
      already_connected: false,
      already_pending: false,
    })
    expect(mockEnqueueNotification).toHaveBeenCalledWith({
      type: 'contact_request_received',
      target: { userId: 'user-2', entityId: 'request-1' },
      peerName: 'Alice',
    })
  })

  it('TC-CT-15: returns 400 on invalid body', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const req = new Request('http://localhost/api/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '' }),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('TC-CT-18: preserves the saved contact but reports a retryable request-queue failure', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockFrom.mockReturnValue({
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(() => Promise.resolve({
            data: { id: 'c1', name: 'Bob', email: 'bob@ex.com' },
            error: null,
          })),
        })),
      })),
    })
    mockRpc.mockResolvedValue({ data: null, error: { message: 'migration unavailable' } })

    const res = await POST(new Request('http://localhost/api/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bob', email: 'bob@ex.com' }),
    }))
    expect(res.status).toBe(201)
    expect((await res.json()).connection_request).toBe('retry_required')
  })

  it('TC-CT-16: returns 409 on duplicate email', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockFrom.mockReturnValue({
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(() => Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate' } })),
        })),
      })),
    })

    const req = new Request('http://localhost/api/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bob', email: 'bob@ex.com' }),
    })
    const res = await POST(req)
    expect(res.status).toBe(409)
  })
})
