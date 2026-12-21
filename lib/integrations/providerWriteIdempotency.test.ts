import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  googleCalendarDate,
  googleEventIdForIdempotencyKey,
  writeEventToGoogle,
} from './google'
import { writeEventToMicrosoft } from './microsoft'

const GOOGLE_CONNECTION = {
  id: 'google-connection',
  userId: 'user-1',
  accessToken: 'google-token',
  refreshToken: null,
  tokenExpiresAt: null,
  syncCursor: null,
} as any

const MICROSOFT_CONNECTION = {
  id: 'microsoft-connection',
  userId: 'user-1',
  accessToken: 'microsoft-token',
  refreshToken: null,
  tokenExpiresAt: null,
  syncCursor: null,
} as any

describe('provider write idempotency and all-day semantics', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses the event timezone when converting an all-day instant to a provider date', () => {
    expect(googleCalendarDate('2026-07-29T15:00:00.000Z', 'Asia/Tokyo')).toBe('2026-07-30')
    expect(googleCalendarDate('2026-07-30T05:00:00.000Z', 'America/Jamaica')).toBe('2026-07-30')
  })

  it('reuses a deterministic Google event ID and treats a duplicate POST as a safe replay', async () => {
    const idempotencyKey = 'command-1:calendar-1:create:v1'
    const expectedId = await googleEventIdForIdempotencyKey(idempotencyKey)
    const fetchMock = vi.fn(async (
      _input: string | URL | Request,
      _init?: RequestInit,
    ): Promise<Response> => new Response())
    fetchMock
      .mockResolvedValueOnce(new Response('', { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: expectedId,
        htmlLink: 'https://calendar.google.test/existing',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await writeEventToGoogle(GOOGLE_CONNECTION, 'primary', {
      title: 'Birthday',
      startTime: '2026-07-29T15:00:00.000Z',
      endTime: '2026-07-30T15:00:00.000Z',
      timezone: 'Asia/Tokyo',
      allDay: true,
      idempotencyKey,
    })

    const createBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(createBody).toMatchObject({
      id: expectedId,
      start: { date: '2026-07-30' },
      end: { date: '2026-07-31' },
    })
    expect(fetchMock.mock.calls[1][0]).toContain(`/events/${expectedId}?conferenceDataVersion=1`)
    expect(result).toMatchObject({ googleEventId: expectedId, htmlLink: 'https://calendar.google.test/existing' })
  })

  it('forwards the operation key through Microsoft Graph transactionId', async () => {
    const fetchMock = vi.fn(async (
      _input: string | URL | Request,
      _init?: RequestInit,
    ) => new Response(JSON.stringify({
      id: 'microsoft-event',
      webLink: 'https://outlook.test/event',
    }), { status: 201, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    await writeEventToMicrosoft(MICROSOFT_CONNECTION, 'calendar-1', {
      title: 'Study Time',
      startTime: '2026-08-03T02:00:00.000Z',
      endTime: '2026-08-03T04:00:00.000Z',
      timezone: 'America/Jamaica',
      idempotencyKey: 'command-1:calendar-1:create:v1',
    })

    const request = fetchMock.mock.calls[0][1]
    expect(request).toBeDefined()
    expect(JSON.parse(String(request?.body))).toMatchObject({
      transactionId: 'command-1:calendar-1:create:v1',
    })
  })
})
