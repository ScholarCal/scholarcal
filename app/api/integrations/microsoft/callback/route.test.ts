import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

import { MICROSOFT_BASE_SCOPES, serializeMicrosoftRequestedScopes } from '@/lib/integrations/microsoftOAuth'
import { MICROSOFT_MAIL_SCOPE } from '@/lib/integrations/scopeCheck'

const { createClientMock, createAdminClientMock, consumeNativeOAuthStateMock, runMicrosoftSyncMock, maybeSingleMock, upsertMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  createAdminClientMock: vi.fn(),
  consumeNativeOAuthStateMock: vi.fn(),
  runMicrosoftSyncMock: vi.fn(),
  maybeSingleMock: vi.fn(),
  upsertMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: createClientMock,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: createAdminClientMock,
}))

vi.mock('@/lib/integrations/nativeOAuthState', async () => {
  const actual = await vi.importActual<typeof import('@/lib/integrations/nativeOAuthState')>('@/lib/integrations/nativeOAuthState')
  return { ...actual, consumeNativeOAuthState: consumeNativeOAuthStateMock }
})

vi.mock('@/lib/integrations/microsoftSyncWorker', () => ({
  runMicrosoftSync: runMicrosoftSyncMock,
}))

import { GET } from './route'

describe('GET /api/integrations/microsoft/callback', () => {
  let supabaseMock: any

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.MICROSOFT_CLIENT_ID = 'client-id'
    process.env.MICROSOFT_CLIENT_SECRET = 'client-secret'
    maybeSingleMock.mockResolvedValue({
      data: { refresh_token: 'refresh-existing', scopes: [MICROSOFT_MAIL_SCOPE] },
      error: null,
    })
    upsertMock.mockResolvedValue({ error: null })
    runMicrosoftSyncMock.mockResolvedValue(undefined)

    const selectSecondEq = vi.fn(() => ({ maybeSingle: maybeSingleMock }))
    const selectFirstEq = vi.fn(() => ({ eq: selectSecondEq }))
    const updateSecondEq = vi.fn(async () => ({ error: null }))
    const updateFirstEq = vi.fn(() => ({ eq: updateSecondEq }))
    supabaseMock = {
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1', email: 'user@example.com' } } })) },
      from: vi.fn(() => ({
        select: vi.fn(() => ({ eq: selectFirstEq })),
        upsert: upsertMock,
        update: vi.fn(() => ({ eq: updateFirstEq })),
      })),
    }
    createClientMock.mockResolvedValue(supabaseMock)
    createAdminClientMock.mockReturnValue(supabaseMock)
    consumeNativeOAuthStateMock.mockResolvedValue(null)
  })

  it('TC-MSO-API-02: exchanges the exact requested scopes and preserves reconnect credentials', async () => {
    const requestedScopes = [...MICROSOFT_BASE_SCOPES, MICROSOFT_MAIL_SCOPE]
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: 'access-new',
          expires_in: 3600,
          scope: 'offline_access User.Read Calendars.ReadWrite',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'ms-user-1', mail: 'outlook@example.com' }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const request = new NextRequest(
      'https://scholarcal.com/api/integrations/microsoft/callback?code=code-1&state=state-1',
      {
        headers: {
          cookie: [
            'microsoft_oauth_state=state-1',
            `microsoft_oauth_scopes=${encodeURIComponent(serializeMicrosoftRequestedScopes(requestedScopes))}`,
          ].join('; '),
        },
      }
    )

    const response = await GET(request)

    expect(response.status).toBe(307)
    const tokenBody = fetchMock.mock.calls[0][1].body as URLSearchParams
    expect(tokenBody.get('scope')).toBe(requestedScopes.join(' '))
    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        refresh_token: 'refresh-existing',
        // Microsoft omitted Mail.Send from the granted token scopes, so the
        // connection must not retain a capability it cannot actually use.
        scopes: expect.arrayContaining([...MICROSOFT_BASE_SCOPES, 'User.Read', 'Calendars.ReadWrite']),
      }),
      { onConflict: 'user_id,provider' }
    )
    expect(upsertMock.mock.calls[0]?.[0].scopes).not.toContain(MICROSOFT_MAIL_SCOPE)
  })

  it('TC-ONB-MSO-01: returns a web sign-in to the dashboard, not the marketing home page', async () => {
    // The intro's Outlook "Connect" leaves the site; it resumes only inside the
    // app shell, and only the dashboard reads ?connected= / ?error=microsoft_*.
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600, scope: MICROSOFT_BASE_SCOPES.join(' ') }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'ms-user-1', mail: 'outlook@example.com' }) })
    vi.stubGlobal('fetch', fetchMock)

    const connected = await GET(new NextRequest(
      'https://scholarcal.com/api/integrations/microsoft/callback?code=code-1&state=state-1',
      { headers: { cookie: 'microsoft_oauth_state=state-1' } },
    ))
    expect(new URL(connected.headers.get('location')!).pathname).toBe('/dashboard')
    expect(new URL(connected.headers.get('location')!).searchParams.get('connected')).toBe('microsoft')

    const denied = await GET(new NextRequest(
      'https://scholarcal.com/api/integrations/microsoft/callback?error=access_denied&state=state-1',
      { headers: { cookie: 'microsoft_oauth_state=state-1' } },
    ))
    expect(new URL(denied.headers.get('location')!).pathname).toBe('/dashboard')
    expect(new URL(denied.headers.get('location')!).searchParams.get('error')).toBe('microsoft_access_denied')
  })

  it("TC-PRV011-01: stores the connected Outlook address, never the ScholarCal account's own sign-in email", async () => {
    // The signed-in ScholarCal user here has a Gmail sign-in address, which
    // is exactly the case that leaked into the Outlook row's displayed email.
    supabaseMock.auth.getUser = vi.fn(async () => ({ data: { user: { id: 'user-1', email: 'person@gmail.com' } } }))
    const requestedScopes = [...MICROSOFT_BASE_SCOPES, MICROSOFT_MAIL_SCOPE]
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'access-new', expires_in: 3600, scope: requestedScopes.join(' ') }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'ms-user-1', mail: 'person@outlook.com' }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const request = new NextRequest(
      'https://scholarcal.com/api/integrations/microsoft/callback?code=code-1&state=state-1',
      {
        headers: {
          cookie: [
            'microsoft_oauth_state=state-1',
            `microsoft_oauth_scopes=${encodeURIComponent(serializeMicrosoftRequestedScopes(requestedScopes))}`,
          ].join('; '),
        },
      },
    )

    await GET(request)

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ user_email: 'person@outlook.com' }),
      { onConflict: 'user_id,provider' },
    )
  })

  it('TC-PRV011-02: stores no email rather than the ScholarCal account email when Graph returns nothing', async () => {
    supabaseMock.auth.getUser = vi.fn(async () => ({ data: { user: { id: 'user-1', email: 'person@gmail.com' } } }))
    const requestedScopes = [...MICROSOFT_BASE_SCOPES, MICROSOFT_MAIL_SCOPE]
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'access-new', expires_in: 3600, scope: requestedScopes.join(' ') }),
      })
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)

    const request = new NextRequest(
      'https://scholarcal.com/api/integrations/microsoft/callback?code=code-1&state=state-1',
      {
        headers: {
          cookie: [
            'microsoft_oauth_state=state-1',
            `microsoft_oauth_scopes=${encodeURIComponent(serializeMicrosoftRequestedScopes(requestedScopes))}`,
          ].join('; '),
        },
      },
    )

    await GET(request)

    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ user_email: null }),
      { onConflict: 'user_id,provider' },
    )
  })

  it('consumes a bearer-started state and returns the system browser to the app', async () => {
    const requestedScopes = [...MICROSOFT_BASE_SCOPES, MICROSOFT_MAIL_SCOPE]
    consumeNativeOAuthStateMock.mockResolvedValue({
      userId: 'native-user',
      provider: 'microsoft',
      requestedScopes,
      returnUrl: 'scholarcal://oauth/microsoft',
    })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ access_token: 'native-access', refresh_token: 'native-refresh', expires_in: 3600, scope: requestedScopes.join(' ') }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'ms-native', mail: 'native@example.com' }),
      })
    vi.stubGlobal('fetch', fetchMock)

    const state = `native.${'a'.repeat(40)}`
    const response = await GET(new NextRequest(
      `https://scholarcal.com/api/integrations/microsoft/callback?code=code-1&state=${state}`,
    ))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('scholarcal://oauth/microsoft?status=connected')
    expect(createClientMock).not.toHaveBeenCalled()
    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'native-user', refresh_token: 'native-refresh' }),
      { onConflict: 'user_id,provider' },
    )
  })
})
