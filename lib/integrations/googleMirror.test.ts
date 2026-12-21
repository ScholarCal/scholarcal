import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('./google', () => ({
  ensureFreshToken: vi.fn(async (_db, connection) => connection),
  writeEventToGoogle: vi.fn(async () => ({ googleEventId: 'g-created-1' })),
  updateEventOnGoogle: vi.fn(async () => ({ googleEventId: 'g-updated-1' })),
}))

import { writeEventToGoogle, updateEventOnGoogle, ensureFreshToken } from './google'
import { upsertGoogleMirrorForCommitment } from './googleMirror'

type MockConfig = {
  calendarIntegration?: any
  calendarIntegrationError?: any
  mirrorLink?: any
  mirrorLinkError?: any
  externalEvent?: any
  externalEventError?: any
  eventLinksInsertError?: any
  eventLinksInsertThrows?: any
  externalEventsInsertError?: any
}

type TableCall = { table: string; action: string; payload?: any; filters?: Array<[string, unknown]> }

function createSupabaseMock(config: MockConfig = {}) {
  const calls: TableCall[] = []

  const query = (table: string) => {
    const filters: Array<[string, unknown]> = []

    const api: any = {
      select: vi.fn(() => api),
      in: vi.fn(() => api),
      eq: vi.fn((column: string, value: unknown) => {
        filters.push([column, value])
        return api
      }),
      maybeSingle: vi.fn(async () => {
        if (table === 'calendar_integrations') {
          return { data: config.calendarIntegration ?? null, error: config.calendarIntegrationError ?? null }
        }
        if (table === 'event_links') {
          return { data: config.mirrorLink ?? null, error: config.mirrorLinkError ?? null }
        }
        if (table === 'external_events') {
          return { data: config.externalEvent ?? null, error: config.externalEventError ?? null }
        }
        return { data: null, error: null }
      }),
      insert: vi.fn((payload: any) => {
        calls.push({ table, action: 'insert', payload, filters: [...filters] })

        if (table === 'event_links') {
          if (config.eventLinksInsertThrows) {
            return Promise.reject(config.eventLinksInsertThrows)
          }
          return Promise.resolve({ error: config.eventLinksInsertError ?? null })
        }

        if (table === 'external_events') {
          return {
            select: () => ({
              single: async () => ({
                data: config.externalEventsInsertError ? null : { id: 'external-db-1', ...payload },
                error: config.externalEventsInsertError ?? null,
              }),
            }),
          }
        }

        return {
          select: () => ({
            single: async () => ({
              data: { id: 'external-db-1', ...payload },
              error: null,
            }),
          }),
        }
      }),
      update: vi.fn((payload: any) => {
        calls.push({ table, action: 'update', payload, filters: [...filters] })
        const updateChain: any = {
          eq: vi.fn((column: string, value: unknown) => {
            filters.push([column, value])
            if (filters.length >= 2) {
              return Promise.resolve({ error: null })
            }
            return updateChain
          }),
        }
        return updateChain
      }),
    }
    return api
  }

  const from = vi.fn((table: string) => query(table))

  return {
    supabase: { from } as any,
    calls,
  }
}

describe('googleMirror.ts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('refreshes the saved integration and recovers a rejected token before mirroring', async () => {
    const { supabase } = createSupabaseMock({ calendarIntegration: {
      id: 'real-integration-id', access_token: 'old', refresh_token: 'refresh',
      token_expires_at: '2020-01-01T00:00:00Z',
    } })
    vi.mocked(ensureFreshToken).mockResolvedValueOnce({ id: 'real-integration-id', accessToken: 'fresh' } as any)
      .mockResolvedValueOnce({ id: 'real-integration-id', accessToken: 'retry-token' } as any)
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce(new Error('GOOGLE_AUTH_EXPIRED'))
    await upsertGoogleMirrorForCommitment(supabase, { userId: 'user-1', event: {
      id: 'event-1', title: 'Meeting', description: null, status: 'confirmed',
      start_time: '2026-10-15T12:00:00Z', end_time: '2026-10-15T13:00:00Z',
    } })
    expect(ensureFreshToken).toHaveBeenNthCalledWith(1, supabase, expect.objectContaining({
      id: 'real-integration-id', refreshToken: 'refresh', tokenExpiresAt: '2020-01-01T00:00:00Z',
    }))
    expect(writeEventToGoogle).toHaveBeenLastCalledWith(expect.objectContaining({ accessToken: 'retry-token' }),
      'primary', expect.objectContaining({ idempotencyKey: 'mirror:user-1:event-1' }))
    expect(writeEventToGoogle).toHaveBeenCalledTimes(2)
  })

  it('does not expire a mirror connection for an OAuth client configuration error', async () => {
    const { supabase, calls } = createSupabaseMock({ calendarIntegration: {
      id: 'real-integration-id', access_token: 'old', refresh_token: 'refresh',
    } })
    vi.mocked(ensureFreshToken).mockRejectedValueOnce(new Error('GOOGLE_TOKEN_REFRESH_FAILED:401'))
    await expect(upsertGoogleMirrorForCommitment(supabase, { userId: 'user-1', event: {
      id: 'event-1', title: 'Meeting', description: null, status: 'confirmed',
      start_time: '2026-10-15T12:00:00Z', end_time: '2026-10-15T13:00:00Z',
    } })).rejects.toThrow('GOOGLE_TOKEN_REFRESH_FAILED:401')
    expect(calls.filter(call => call.table === 'calendar_integrations' && call.action === 'update')).toEqual([])
  })

  it('TC-GM-01: creates google mirror + mirror link when commitment is confirmed and no mirror exists', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(writeEventToGoogle).toHaveBeenCalledTimes(1)
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
    expect(calls.some((c) => c.table === 'external_events' && c.action === 'insert')).toBe(true)
    expect(calls.some((c) => c.table === 'event_links' && c.action === 'insert' && c.payload.link_type === 'mirror')).toBe(true)
  })

  it('TC-GM-01B: includes Google Meet conferenceData when createMeetingLink=true', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Client Call',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
      createMeetingLink: true,
    })

    expect(writeEventToGoogle).toHaveBeenCalledWith(
      expect.any(Object),
      'primary',
      expect.objectContaining({
        title: 'Client Call',
        addMeet: true,
      })
    )
  })

  it('TC-GM-02: updates existing google mirror when commitment is confirmed and mirror link exists', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: { external_event_id: 'external-1' },
      externalEvent: { id: 'external-1', external_calendar_id: 'primary', external_event_id: 'g-evt-1' },
    })

    await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: 'focus',
        location: 'Home',
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(updateEventOnGoogle).toHaveBeenCalledTimes(1)
    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(calls.some((c) => c.table === 'external_events' && c.action === 'update')).toBe(true)
  })

  it('TC-GM-03: does not write mirror when commitment is not confirmed', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
    })

    await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Tentative Block',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'tentative',
      },
    })

    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
    expect(calls.filter((c) => c.table === 'external_events' || c.table === 'event_links').length).toBe(0)
  })

  it('TC-GM-42: treats whitespace/case variants of confirmed status as confirmed for mirror gating', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: ' Confirmed ',
      },
    })

    expect(writeEventToGoogle).toHaveBeenCalledTimes(1)
    expect(calls.some((c) => c.table === 'event_links' && c.action === 'insert')).toBe(true)
  })

  it('TC-GM-04: marks Google integration expired and skips mirror on invalid_grant/token expiration errors', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce(new Error('invalid_grant: Token has been expired or revoked'))

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: true, reason: 'token_expired' })
    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-05: recreates mirror when link exists but referenced external_event record is missing', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: { external_event_id: 'external-missing' },
      externalEvent: null,
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: false, mode: 'created' })
    expect(writeEventToGoogle).toHaveBeenCalledTimes(1)
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
    expect(calls.some((c) => c.table === 'external_events' && c.action === 'insert')).toBe(true)
    expect(calls.some((c) => c.table === 'event_links' && c.action === 'insert' && c.payload.link_type === 'mirror')).toBe(true)
  })

  it('TC-GM-06: skips mirror and marks integration expired when token is already expired and no refresh token exists', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: {
        access_token: 'access-1',
        refresh_token: null,
        token_expires_at: '2020-01-01T00:00:00.000Z',
      },
      mirrorLink: null,
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: true, reason: 'token_expired' })
    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-07: attempts mirror create when token is expired but refresh token is present (refresh-capable path)', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: {
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_expires_at: '2020-01-01T00:00:00.000Z',
      },
      mirrorLink: null,
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: false, mode: 'created' })
    expect(writeEventToGoogle).toHaveBeenCalledTimes(1)
    expect(calls.some((c) => c.table === 'calendar_integrations' && c.action === 'update')).toBe(false)
  })

  it('TC-GM-08: treats duplicate mirror-link insert as conflict-safe no-op (idempotent create path)', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertThrows: { code: '23505', message: 'duplicate key value violates unique constraint' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })
  })

  it('TC-GM-09: treats duplicate mirror-link insert error response as conflict-safe no-op (non-throwing supabase path)', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertError: { code: '23505', message: 'duplicate key value violates unique constraint' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })
  })

  it('TC-GM-09B: treats whitespace-padded unique-violation code as conflict-safe no-op', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertError: { code: ' 23505 ', message: 'insert failed' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })
  })

  it('TC-GM-10: treats unique-constraint wording without duplicate-key phrase as conflict-safe no-op', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertError: {
        message: 'insert or update on table "event_links" violates unique constraint "event_links_user_event_id_link_type_key"',
      },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })
  })

  it('TC-GM-11: marks integration expired on status-code-only 401 errors (no token text)', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({ code: 401, message: 'Request failed' })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-12: throws when mirror-link insert returns non-duplicate error response', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertError: { code: '42501', message: 'permission denied for table event_links' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).rejects.toMatchObject({ code: '42501' })
  })

  it('TC-GM-13: attempts mirror create when access token is missing but refresh token exists (refresh-capable cold-start)', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: {
        access_token: null,
        refresh_token: 'refresh-1',
        token_expires_at: '2020-01-01T00:00:00.000Z',
      },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })

    expect(writeEventToGoogle).toHaveBeenCalledTimes(1)
  })

  it('TC-GM-14: invalid_grant on updateEventOnGoogle marks integration expired and returns token_expired (mirror update path)', async () => {
    vi.mocked(updateEventOnGoogle).mockRejectedValueOnce(new Error('invalid_grant: Token has been revoked'))

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: { external_event_id: 'external-1' },
      externalEvent: { id: 'external-1', external_calendar_id: 'primary', external_event_id: 'g-evt-1' },
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: true, reason: 'token_expired' })
    expect(updateEventOnGoogle).toHaveBeenCalledTimes(1)
    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-15: non-token-expired error on updateEventOnGoogle propagates and does not mark integration expired', async () => {
    vi.mocked(updateEventOnGoogle).mockRejectedValueOnce(new Error('NETWORK_TIMEOUT: upstream unavailable'))

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: { external_event_id: 'external-1' },
      externalEvent: { id: 'external-1', external_calendar_id: 'primary', external_event_id: 'g-evt-1' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).rejects.toThrow('NETWORK_TIMEOUT')

    const expiredCalls = calls.filter(
      (c) => c.table === 'calendar_integrations' && c.action === 'update' && c.payload?.status === 'expired'
    )
    expect(expiredCalls).toHaveLength(0)
  })

  it('TC-GM-16: marks integration expired when provider returns "token is expired" wording (refresh/expiry classifier hardening)', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce(new Error('Request failed: Access token is expired'))

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: true, reason: 'token_expired' })
    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-17: marks integration expired when provider returns authError reason payload without explicit token wording', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'Request failed',
      response: {
        status: 403,
        data: {
          error: {
            errors: [{ reason: 'authError' }],
          },
        },
      },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-18: marks integration expired when provider reason is invalidCredentials (refresh/expiry classifier parity)', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'Request failed',
      response: {
        status: 403,
        data: {
          error: {
            errors: [{ reason: 'invalidCredentials' }],
          },
        },
      },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-19: treats generic constraint wording on mirror-link insert as conflict-safe no-op', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertError: {
        message: 'insert or update on table "event_links" violates constraint "event_links_user_event_id_link_type_key"',
      },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })
  })

  it('TC-GM-20: duplicate external_events insert race resolves via existing row lookup and remains conflict-safe', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      externalEventsInsertError: {
        code: '23505',
        message: 'duplicate key value violates unique constraint',
      },
      externalEvent: { id: 'external-existing-1', external_calendar_id: 'primary', external_event_id: 'g-created-1' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })

    expect(calls.some((c) => c.table === 'event_links' && c.action === 'insert')).toBe(true)
  })

  it('TC-GM-21: expired integration with missing access token and no refresh token is classified as token_expired (not no_google_connection)', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: {
        access_token: null,
        refresh_token: null,
        token_expires_at: '2020-01-01T00:00:00.000Z',
      },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-22: marks integration expired when provider surfaces invalid_grant in error.code without token wording in message', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({ code: 'invalid_grant', message: 'Request failed' })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-23: marks integration expired when provider surfaces invalidGrant variant in error.code (token-expiry classifier parity)', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({ code: 'invalidGrant', message: 'Request failed' })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-24: throws and performs no mirror writes when integration lookup fails (conflict-safe mirror preflight)', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegrationError: { message: 'integration lookup timeout' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).rejects.toMatchObject({ message: 'integration lookup timeout' })

    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
    expect(calls.filter((c) => c.table === 'external_events' || c.table === 'event_links')).toHaveLength(0)
  })

  it('TC-GM-25: throws and does not create duplicate mirror when mirror-link lookup fails', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLinkError: { message: 'event_links read failed' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).rejects.toMatchObject({ message: 'event_links read failed' })

    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
    expect(calls.filter((c) => c.table === 'external_events' || c.table === 'event_links')).toHaveLength(0)
  })

  it('TC-GM-26: marks integration expired when auth failure surfaces as whitespace-padded 401 code', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({ code: ' 401 ', message: 'Request failed' })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-27: treats details-only unique conflict on mirror-link insert as conflict-safe no-op', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertError: {
        message: 'insert failed',
        details: 'Key (user_event_id, link_type)=(evt-1, mirror) already exists.',
      },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })
  })

  it('TC-GM-28: treats duplicate-entry wording on mirror-link insert as conflict-safe no-op', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
      eventLinksInsertError: {
        message: "Duplicate entry 'evt-1-mirror' for key 'event_links_user_event_id_link_type_key'",
      },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: false, mode: 'created' })
  })

  it('TC-GM-36: marks integration expired when only response.status is 401 (no code, no error.status field on root)', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'auth failed',
      response: { status: 401 },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-37: throws and makes no Google API calls when external_events lookup fails after mirror link is found', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: { external_event_id: 'external-1' },
      externalEventError: { message: 'external_events lookup timeout' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).rejects.toMatchObject({ message: 'external_events lookup timeout' })

    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
    expect(calls.filter((c) => c.table === 'external_events' && c.action === 'insert')).toHaveLength(0)
  })

  it('TC-GM-38: bypasses pre-flight expiry check when token_expires_at is an unparseable date string (NaN) and proceeds to create', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: {
        access_token: 'access-1',
        refresh_token: null,
        token_expires_at: 'not-a-valid-date',
      },
      mirrorLink: null,
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: false, mode: 'created' })
    expect(writeEventToGoogle).toHaveBeenCalledTimes(1)
    expect(calls.filter((c) => c.table === 'calendar_integrations' && c.action === 'update')).toHaveLength(0)
  })

  it('TC-GM-39: whitespace-only refresh token treated as absent — pre-flight expiry triggers for expired token', async () => {
    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: {
        access_token: 'access-1',
        refresh_token: '   ',
        token_expires_at: '2020-01-01T00:00:00.000Z',
      },
      mirrorLink: null,
    })

    const result = await upsertGoogleMirrorForCommitment(supabase, {
      userId: 'user-1',
      event: {
        id: 'evt-1',
        title: 'Deep Work',
        description: null,
        location: null,
        start_time: '2026-02-24T14:00:00.000Z',
        end_time: '2026-02-24T15:00:00.000Z',
        status: 'confirmed',
      },
    })

    expect(result).toEqual({ skipped: true, reason: 'token_expired' })
    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-40: marks integration expired when provider payload uses string error=invalid_grant without explicit message hints', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'Request failed',
      response: {
        status: 400,
        data: {
          error: 'invalid_grant',
        },
      },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-41: marks integration expired when provider payload uses string error=unauthorized_client', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'Request failed',
      response: {
        status: 401,
        data: {
          error: 'unauthorized_client',
        },
      },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-29: marks integration expired when Google responds with UNAUTHENTICATED status payload (token refresh/expiry path)', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'Request failed',
      response: { data: { error: { status: 'UNAUTHENTICATED' } } },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-30: marks integration expired when authError appears in non-first provider error reason entry', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'Request failed',
      response: {
        status: 403,
        data: {
          error: {
            errors: [{ reason: 'rateLimitExceeded' }, { reason: 'authError' }],
          },
        },
      },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-34: marks integration expired when provider payload only includes numeric error.code=401 (token refresh/expiry classifier)', async () => {
    vi.mocked(writeEventToGoogle).mockRejectedValueOnce({
      message: 'Request failed',
      response: {
        data: {
          error: { code: 401 },
        },
      },
    })

    const { supabase, calls } = createSupabaseMock({
      calendarIntegration: { access_token: 'access-1', refresh_token: 'refresh-1' },
      mirrorLink: null,
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Deep Work',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'confirmed',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'token_expired' })

    expect(calls).toContainEqual(
      expect.objectContaining({
        table: 'calendar_integrations',
        action: 'update',
        payload: expect.objectContaining({ status: 'expired' }),
      })
    )
  })

  it('TC-GM-35: cancellation flow short-circuits before integration lookup and returns not_confirmed', async () => {
    const { supabase } = createSupabaseMock({
      calendarIntegrationError: { message: 'should-not-be-read-on-cancel' },
    })

    await expect(
      upsertGoogleMirrorForCommitment(supabase, {
        userId: 'user-1',
        event: {
          id: 'evt-1',
          title: 'Canceled Session',
          description: null,
          location: null,
          start_time: '2026-02-24T14:00:00.000Z',
          end_time: '2026-02-24T15:00:00.000Z',
          status: 'cancelled',
        },
      })
    ).resolves.toEqual({ skipped: true, reason: 'not_confirmed' })

    expect(writeEventToGoogle).not.toHaveBeenCalled()
    expect(updateEventOnGoogle).not.toHaveBeenCalled()
  })

})
