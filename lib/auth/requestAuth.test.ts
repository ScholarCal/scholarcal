import { beforeEach, describe, expect, it, vi } from 'vitest'

const cookieGetUser = vi.fn()
const bearerGetUser = vi.fn()
const createBearerClient = vi.fn((_url?: unknown, _key?: unknown, _options?: unknown) => ({ auth: { getUser: bearerGetUser } }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({ auth: { getUser: cookieGetUser } }),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: (url: unknown, key: unknown, options: unknown) => createBearerClient(url, key, options),
}))

import { authenticateRequest, readBearerToken } from './requestAuth'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
  cookieGetUser.mockResolvedValue({ data: { user: { id: 'cookie-user' } }, error: null })
  bearerGetUser.mockResolvedValue({ data: { user: { id: 'mobile-user' } }, error: null })
})

describe('authenticateRequest', () => {
  it('authenticates a cookie request with the server client', async () => {
    const auth = await authenticateRequest(new Request('https://scholarcal.com/api/events'))

    expect(auth?.user.id).toBe('cookie-user')
    expect(auth?.authMode).toBe('cookie')
    expect(cookieGetUser).toHaveBeenCalledWith()
    expect(createBearerClient).not.toHaveBeenCalled()
  })

  it('authenticates a bearer request with an RLS-configured client', async () => {
    const auth = await authenticateRequest(new Request('https://scholarcal.com/api/events', {
      headers: { authorization: 'Bearer mobile-access-token' },
    }))

    expect(auth?.user.id).toBe('mobile-user')
    expect(auth?.authMode).toBe('bearer')
    expect(bearerGetUser).toHaveBeenCalledWith('mobile-access-token')
    expect(createBearerClient).toHaveBeenCalledWith(
      'https://project.supabase.co',
      'anon-key',
      expect.objectContaining({
        global: { headers: { Authorization: 'Bearer mobile-access-token' } },
      }),
    )
  })

  it('does not fall back to cookies for an invalid bearer token', async () => {
    bearerGetUser.mockResolvedValue({ data: { user: null }, error: new Error('bad jwt') })

    const auth = await authenticateRequest(new Request('https://scholarcal.com/api/events', {
      headers: { authorization: 'Bearer invalid-token' },
    }))

    expect(auth).toBeNull()
    expect(cookieGetUser).not.toHaveBeenCalled()
  })

  it('rejects malformed Authorization headers', async () => {
    const auth = await authenticateRequest(new Request('https://scholarcal.com/api/events', {
      headers: { authorization: 'Basic abc123' },
    }))

    expect(auth).toBeNull()
    expect(cookieGetUser).not.toHaveBeenCalled()
  })
})

describe('readBearerToken', () => {
  it('accepts case-insensitive Bearer with flexible whitespace', () => {
    const request = new Request('https://scholarcal.com', {
      headers: { authorization: 'bearer   access-token' },
    })
    expect(readBearerToken(request)).toBe('access-token')
  })
})
