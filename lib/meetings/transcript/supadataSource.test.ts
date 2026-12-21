import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { supadataReportedNoCaptions } from './recordedOutcome'
import { InnerTubePlayerSource, SupadataSource, TimedTextSource, defaultTranscriptSources } from './sources'

const fetchMock = vi.fn()
const KEY = 'supadata-test-key'
const video = { videoId: 'abc123', url: 'https://youtu.be/abc123' }

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function reply(status: number, body: unknown = {}, billable?: string) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(billable ? { 'x-billable-requests': billable } : {}),
    json: () => Promise.resolve(body),
  }
}

/** A clock that advances by each sleep, so polling tests run instantly. */
function fakeClock() {
  let now = 0
  return { now: () => now, sleep: async (ms: number) => { now += ms } }
}

describe('SupadataSource (MTG-015)', () => {
  it('TC-YT-SUP-01: requests the watch URL in native mode with the x-api-key header and a 20 s timeout', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    fetchMock.mockResolvedValueOnce(reply(200, { content: [{ text: 'one' }, { text: 'two' }], lang: 'en' }, '1'))

    const outcome = await new SupadataSource(KEY).fetch(video)

    expect(outcome).toEqual({ ok: true, transcript: 'one two', language: 'en' })
    const [url, init] = fetchMock.mock.calls[0]
    const parsed = new URL(String(url))
    expect(parsed.origin + parsed.pathname).toBe('https://api.supadata.ai/v1/transcript')
    expect(parsed.searchParams.get('url')).toBe('https://www.youtube.com/watch?v=abc123')
    expect(parsed.searchParams.get('mode')).toBe('native')
    expect(init.headers['x-api-key']).toBe(KEY)
    expect(timeout).toHaveBeenCalledWith(20_000)
    timeout.mockRestore()
  })

  it('TC-YT-SUP-02: accepts a plain-text content string', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { content: 'plain  text\ntranscript', lang: 'de' }))

    await expect(new SupadataSource(KEY).fetch(video)).resolves.toEqual({ ok: true, transcript: 'plain text transcript', language: 'de' })
  })

  it.each([
    [206, 'no_captions'],
    [401, 'blocked'],
    [402, 'blocked'],
    [429, 'blocked'],
    [403, 'blocked'],
    [404, 'unavailable'],
    [500, 'network'],
  ])('TC-YT-SUP-03: maps HTTP %s to %s', async (status, reason) => {
    fetchMock.mockResolvedValueOnce(reply(status, { error: 'x' }))

    const outcome = await new SupadataSource(KEY).fetch(video)

    expect(outcome).toMatchObject({ ok: false, reason })
  })

  it('TC-YT-SUP-04: an empty 200 transcript is no_captions', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { content: [], lang: 'en' }))

    await expect(new SupadataSource(KEY).fetch(video)).resolves.toMatchObject({ ok: false, reason: 'no_captions' })
  })

  it('TC-YT-SUP-05: a transport failure is network and does not leak the key', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error(`boom ${KEY}`), { name: 'TimeoutError' }))

    const outcome = await new SupadataSource(KEY).fetch(video)

    expect(outcome).toMatchObject({ ok: false, reason: 'network' })
    expect(JSON.stringify(outcome)).not.toContain(KEY)
  })

  it('TC-YT-SUP-06: polls a 202 job until it completes', async () => {
    const clock = fakeClock()
    fetchMock
      .mockResolvedValueOnce(reply(202, { jobId: 'job-1' }, '1'))
      .mockResolvedValueOnce(reply(200, { status: 'active' }))
      .mockResolvedValueOnce(reply(200, { status: 'completed', content: [{ text: 'late' }, { text: 'result' }], lang: 'en' }))

    const result = await new SupadataSource(KEY, clock).fetchDetailed(video)

    expect(result).toMatchObject({ ok: true, transcript: 'late result', segmentCount: 2, billableRequests: 1 })
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://api.supadata.ai/v1/transcript/job-1')
    expect(fetchMock.mock.calls[1][1].headers['x-api-key']).toBe(KEY)
  })

  it('TC-YT-SUP-07: gives up on a 202 job after the bounded poll budget', async () => {
    const clock = fakeClock()
    fetchMock.mockResolvedValueOnce(reply(202, { jobId: 'job-2' }))
    fetchMock.mockResolvedValue(reply(200, { status: 'queued' }))

    const outcome = await new SupadataSource(KEY, { ...clock, pollBudgetMs: 5_000, pollIntervalMs: 1_000 }).fetch(video)

    expect(outcome).toMatchObject({ ok: false, reason: 'network' })
    // Polls at 1-4 s; the slot at 5 s has no time left, so no request is made.
    expect(fetchMock).toHaveBeenCalledTimes(1 + 4)
  })

  it('TC-YT-SUP-08: a failed job is no_captions', async () => {
    const clock = fakeClock()
    fetchMock
      .mockResolvedValueOnce(reply(202, { jobId: 'job-3' }))
      .mockResolvedValueOnce(reply(200, { status: 'failed', error: { message: 'nope' } }))

    await expect(new SupadataSource(KEY, clock).fetch(video)).resolves.toMatchObject({ ok: false, reason: 'no_captions' })
  })

  it('TC-YT-SUP-12: a 200 whose body fails to download or decode is network, never the recorded no_captions', async () => {
    fetchMock.mockResolvedValueOnce({ ...reply(200), json: () => Promise.reject(new Error('socket closed mid-body')) })
    fetchMock.mockResolvedValueOnce(reply(200, { lang: 'en' }))

    for (let i = 0; i < 2; i += 1) {
      const outcome = await new SupadataSource(KEY).fetch(video)
      expect(outcome).toMatchObject({ ok: false, reason: 'network' })
      // So neither summary route writes the supadata_no_captions marker on the queue item.
      const reason = outcome.ok ? 'ok' : outcome.reason
      expect(supadataReportedNoCaptions({ details: { attempts: [{ id: 'supadata', reason }] } })).toBe(false)
    }
  })

  it('TC-YT-SUP-13: polling never outlives its budget: sleeps and request timeouts are capped by the time left', async () => {
    let now = 0
    const clock = { now: () => now, sleep: async (ms: number) => { now += ms } }
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    fetchMock.mockResolvedValueOnce(reply(202, { jobId: 'job-4' }))
    // Each poll answers "queued" after 3.5 s; the budget is 5 s.
    fetchMock.mockImplementation(async () => { now += 3_500; return reply(200, { status: 'queued' }) })

    const outcome = await new SupadataSource(KEY, { ...clock, pollBudgetMs: 5_000, pollIntervalMs: 1_000 }).fetch(video)

    expect(outcome).toMatchObject({ ok: false, reason: 'network' })
    expect(now).toBeLessThanOrEqual(5_000)
    // First request 20 s; polls get at most what is left (4 s, then 0.5 s is slept away).
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([20_000, 4_000])
    timeout.mockRestore()
  })

  it('TC-YT-SUP-09: without a key it declines as not_configured and makes no request', async () => {
    await expect(new SupadataSource('').fetch(video)).resolves.toMatchObject({ ok: false, reason: 'not_configured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('defaultTranscriptSources (MTG-004)', () => {
  it('TC-YT-SUP-10: puts Supadata first when SUPADATA_API_KEY is set and drops timedtext', () => {
    const sources = defaultTranscriptSources({ SUPADATA_API_KEY: KEY })
    expect(sources[0]).toBeInstanceOf(SupadataSource)
    expect(sources.some((source) => source instanceof TimedTextSource)).toBe(false)
    expect(sources.some((source) => source instanceof InnerTubePlayerSource)).toBe(true)
  })

  it('TC-YT-SUP-11: omits Supadata when no key is set', () => {
    const sources = defaultTranscriptSources({})
    expect(sources.map((source) => source.id)).toEqual(['innertube'])
  })
})
