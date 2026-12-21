import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MICROSOFT_MAIL_READ_SCOPE, MICROSOFT_MAIL_READ_WRITE_SCOPE, MICROSOFT_MAIL_SCOPE } from '@/lib/integrations/scopeCheck'
import { parseMicrosoftRequestedScopes } from '@/lib/integrations/microsoftOAuth'

const { createClientMock, maybeSingleMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  maybeSingleMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: createClientMock,
}))

import { GET } from './route'

describe('GET /api/integrations/microsoft/connect', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.MICROSOFT_CLIENT_ID = 'client-id'
    maybeSingleMock.mockResolvedValue({ data: { scopes: [MICROSOFT_MAIL_READ_SCOPE] }, error: null })

    const secondEq = vi.fn(() => ({ maybeSingle: maybeSingleMock }))
    const firstEq = vi.fn(() => ({ eq: secondEq }))
    createClientMock.mockResolvedValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
      from: vi.fn(() => ({ select: vi.fn(() => ({ eq: firstEq })) })),
    })
  })

  it('TC-MSO-API-01: reconnect auth URL and cookie include existing plus newly requested grants', async () => {
    const response = await GET(new Request(
      'https://scholarcal.com/api/integrations/microsoft/connect?scope=mail'
    ) as never)

    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location')!)
    const authorizeScopes = location.searchParams.get('scope')!.split(' ')
    expect(authorizeScopes).toEqual(expect.arrayContaining([
      MICROSOFT_MAIL_READ_SCOPE,
      MICROSOFT_MAIL_SCOPE,
      MICROSOFT_MAIL_READ_WRITE_SCOPE,
    ]))

    const setCookies = response.headers.getSetCookie()
    const scopeCookie = setCookies
      .find((cookie) => cookie.startsWith('microsoft_oauth_scopes='))
      ?.split(';', 1)[0]
      .split('=', 2)[1]

    expect(parseMicrosoftRequestedScopes(decodeURIComponent(scopeCookie!))).toEqual(authorizeScopes)
  })
})
