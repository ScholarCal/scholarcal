import { afterEach, describe, expect, it, vi } from 'vitest'

const ensureFreshZoomToken = vi.hoisted(() => vi.fn())
vi.mock('@/lib/integrations/zoom', () => ({ ensureFreshZoomToken }))

import { ZoomConferencingProvider } from './zoomConferencing'

const CONNECTED = { accessToken: 'zoom-token', zoomUserId: 'zoom-user-1' }

const INPUT = {
  title: 'Advising Appointment',
  start_time: '2026-09-08T14:00:00.000Z',
  end_time: '2026-09-08T14:30:00.000Z',
  description: 'Fall registration',
}

function provider() {
  return new ZoomConferencingProvider({}, 'user-ethan')
}

afterEach(() => { vi.restoreAllMocks(); ensureFreshZoomToken.mockReset() })

function mockZoom(response: unknown, ok = true, status = 201) {
  const fetchMock = vi.fn(async () => ({
    ok,
    status,
    json: async () => response,
    text: async () => JSON.stringify(response),
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('a successful meeting', () => {
  it('TC-ZM-01: returns the join link, id, and host link', async () => {
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    mockZoom({ id: 89012345678, join_url: 'https://zoom.us/j/89012345678', start_url: 'https://zoom.us/s/host', uuid: 'abc==' })

    const outcome = await provider().createMeeting(INPUT)

    expect(outcome.conferencing).toMatchObject({
      type: 'zoom',
      status: 'success',
      conferenceLink: 'https://zoom.us/j/89012345678',
      conferenceId: '89012345678',
      conferenceHostLink: 'https://zoom.us/s/host',
      error: null,
    })
  })

  it('TC-ZM-02: sends a scheduled meeting with the right duration', async () => {
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    const fetchMock = mockZoom({ id: 1, join_url: 'https://zoom.us/j/1' })

    await provider().createMeeting(INPUT)

    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body)
    // type 1 is an instant meeting and ignores start_time entirely.
    expect(body.type).toBe(2)
    expect(body.duration).toBe(30)
    expect(body.topic).toBe('Advising Appointment')
  })

  it('TC-ZM-03: creates no external calendar event to mirror', async () => {
    // Zoom is not a calendar, unlike Meet and Teams.
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    mockZoom({ id: 1, join_url: 'https://zoom.us/j/1' })
    expect((await provider().createMeeting(INPUT)).externalEventId).toBeNull()
  })

  it('TC-ZM-04: keeps a long title inside Zoom’s topic limit', async () => {
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    const fetchMock = mockZoom({ id: 1, join_url: 'https://zoom.us/j/1' })

    await provider().createMeeting({ ...INPUT, title: 'A'.repeat(400) })

    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body)
    expect(body.topic.length).toBeLessThanOrEqual(200)
  })

  it('TC-ZM-05: never sends an empty topic, which Zoom rejects', async () => {
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    const fetchMock = mockZoom({ id: 1, join_url: 'https://zoom.us/j/1' })

    await provider().createMeeting({ ...INPUT, title: '   ' })

    expect(JSON.parse((fetchMock.mock.calls[0] as any)[1].body).topic).toBe('ScholarCal Meeting')
  })
})

describe('failures never throw', () => {
  // The contract in lib/providers/types.ts: an event commit must survive a
  // broken side effect. Losing the event because Zoom is down is worse than
  // losing the link.
  it('TC-ZM-06: a disconnected account returns a failed result', async () => {
    ensureFreshZoomToken.mockRejectedValue(new Error('ZOOM_NOT_CONNECTED'))
    const outcome = await provider().createMeeting(INPUT)
    expect(outcome.conferencing.status).toBe('failed')
    expect(outcome.conferencing.error).toMatch(/not connected/i)
  })

  it('TC-ZM-07: an expired refresh token asks for reauthorization', async () => {
    ensureFreshZoomToken.mockRejectedValue(new Error('invalid_grant'))
    const outcome = await provider().createMeeting(INPUT)
    expect(outcome.conferencing.error).toMatch(/reauthorized/i)
  })

  it('TC-ZM-08: a Zoom API error is reported, not thrown', async () => {
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    mockZoom({ message: 'Meeting limit reached' }, false, 429)
    const outcome = await provider().createMeeting(INPUT)
    expect(outcome.conferencing.status).toBe('failed')
    expect(outcome.conferencing.error).toContain('429')
  })

  it('TC-ZM-09: a network failure is reported, not thrown', async () => {
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNRESET') }))
    const outcome = await provider().createMeeting(INPUT)
    expect(outcome.conferencing.status).toBe('failed')
    expect(outcome.conferencing.error).toMatch(/ECONNRESET/)
  })

  it('TC-ZM-10: a response with no join link is a failure, not a success with null', async () => {
    ensureFreshZoomToken.mockResolvedValue(CONNECTED)
    mockZoom({ id: 1 })
    const outcome = await provider().createMeeting(INPUT)
    expect(outcome.conferencing.status).toBe('failed')
    expect(outcome.conferencing.conferenceLink).toBeNull()
  })
})
