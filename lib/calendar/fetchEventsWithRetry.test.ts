import { describe, expect, it, vi } from 'vitest'
import { EventsRequestError, describeEventsFailure, fetchEventsJson, isRetryableStatus } from './fetchEventsWithRetry'

const noSleep = async () => {}
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
const fail = (status: number, body = 'boom') => ({ ok: false, status, json: async () => ({}), text: async () => body })

describe('fetchEventsJson', () => {
  it('TC-EVT-F1: a blip no longer empties the calendar — it retries and succeeds', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(fail(500))
      .mockResolvedValueOnce(ok({ events: [{ id: 'e1' }] }))
    const data = await fetchEventsJson<{ events: unknown[] }>('/api/unified/events', { fetchImpl: fetchImpl as never, sleep: noSleep })
    expect(data.events).toHaveLength(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('TC-EVT-F2: retries a dropped connection too', async () => {
    const fetchImpl = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok({ events: [] }))
    await expect(fetchEventsJson('/api/unified/events', { fetchImpl: fetchImpl as never, sleep: noSleep })).resolves.toEqual({ events: [] })
  })

  it('TC-EVT-F3: gives up after the last attempt and says what went wrong', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(fail(503))
    const error = await fetchEventsJson('/api/unified/events', { fetchImpl: fetchImpl as never, sleep: noSleep, attempts: 3 })
      .catch((caught) => caught as EventsRequestError)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(error).toBeInstanceOf(EventsRequestError)
    expect((error as EventsRequestError).status).toBe(503)
    expect((error as EventsRequestError).message).toContain('server error 503')
  })

  it('TC-EVT-F4: does not retry an expired session, and names it', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(fail(401, 'Unauthorized'))
    const error = await fetchEventsJson('/api/unified/events', { fetchImpl: fetchImpl as never, sleep: noSleep })
      .catch((caught) => caught as EventsRequestError)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect((error as EventsRequestError).message).toMatch(/session expired/i)
  })

  it('TC-EVT-F5: a cancelled request is the caller moving on, not an error to report', async () => {
    const abort = new DOMException('The user aborted a request.', 'AbortError')
    const fetchImpl = vi.fn().mockRejectedValue(abort)
    await expect(fetchEventsJson('/api/unified/events', { fetchImpl: fetchImpl as never, sleep: noSleep })).rejects.toBe(abort)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})

describe('failure descriptions', () => {
  it('TC-EVT-F6: retries only what is worth retrying', () => {
    expect([408, 429, 500, 502, 503, 504].every(isRetryableStatus)).toBe(true)
    expect([400, 401, 403, 404, 422].some(isRetryableStatus)).toBe(false)
  })

  it('TC-EVT-F7: an offline device is told to expect a retry', () => {
    expect(describeEventsFailure(null, 'Failed to fetch')).toMatch(/connection/i)
  })
})
