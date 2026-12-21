import { beforeEach, describe, expect, it, vi } from 'vitest'

const cookieSet = vi.fn()
const currentUser: { id: string; email?: string } = { id: 'u1' }
vi.mock('next/headers', () => ({ cookies: async () => ({ set: cookieSet, get: vi.fn() }) }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { ...currentUser } }, error: null }) } }),
}))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  currentUser.id = 'u1'
  delete currentUser.email
  vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
  vi.stubEnv('GOOGLE_CLIENT_ID', 'client')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://scholarcal.test')
})

async function authUrl(query: string) {
  const res = await GET(new Request(`https://scholarcal.test/api/integrations/google/connect${query}`) as any)
  expect(res.status).toBe(302)
  return new URL(res.headers.get('location') ?? '')
}

describe('GET /api/integrations/google/connect', () => {
  it('TC-GCONN-01: plain connect still requests incremental auth so earlier Gmail grants are kept', async () => {
    const url = await authUrl('')
    expect(url.searchParams.get('include_granted_scopes')).toBe('true')
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/calendar')
  })

  it('TC-GCONN-02: scope=mail,inbox requests send and inbox scopes together for an allowlisted user', async () => {
    currentUser.id = '0df3238d-6eb0-4845-a91f-0662fe5ef876'
    const scopes = (await authUrl('?scope=mail,inbox')).searchParams.get('scope')?.split(' ') ?? []
    expect(scopes).toEqual(expect.arrayContaining([
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.readonly',
    ]))
  })

  it('TC-GCONN-04 (SEC-009): non-allowlisted users never get gmail.readonly/gmail.modify, even with scope=inbox', async () => {
    for (const query of ['?scope=mail,inbox', '?scope=inbox', '?scope=mail&scope=inbox']) {
      const scopes = (await authUrl(query)).searchParams.get('scope')?.split(' ') ?? []
      expect(scopes, query).not.toContain('https://www.googleapis.com/auth/gmail.readonly')
      expect(scopes, query).not.toContain('https://www.googleapis.com/auth/gmail.modify')
      expect(scopes, query).toContain('https://www.googleapis.com/auth/calendar')
    }
    const mailScopes = (await authUrl('?scope=mail,inbox')).searchParams.get('scope')?.split(' ') ?? []
    expect(mailScopes).toEqual([
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.compose',
    ])
  })

  it('TC-GCONN-05 (SEC-009): GMAIL_INBOX_ALLOWLIST emails unlock the inbox scopes', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'tester@example.com')
    currentUser.id = 'test-user'
    currentUser.email = 'tester@example.com'
    const scopes = (await authUrl('?scope=inbox')).searchParams.get('scope')?.split(' ') ?? []
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.readonly')
    expect(scopes).toContain('https://www.googleapis.com/auth/gmail.modify')
  })

  it('TC-GCONN-03: stores a same-origin return_to and ignores external ones', async () => {
    await authUrl('?scope=mail&return_to=%2Fmeetings')
    expect(cookieSet).toHaveBeenCalledWith('oauth_return_to', '/meetings', expect.any(Object))

    cookieSet.mockClear()
    await authUrl('?return_to=https%3A%2F%2Fevil.example')
    expect(cookieSet).not.toHaveBeenCalledWith('oauth_return_to', expect.anything(), expect.anything())
  })
})
