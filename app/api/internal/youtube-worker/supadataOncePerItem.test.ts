import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * TC-YT-SUP-ONCE-01..05 (MTG-015): a queue item asks Supadata at most once for
 * a captionless video. The real resolver and sources run; only `fetch` and the
 * database are faked, and every request to api.supadata.ai is counted.
 */

const ITEM_ID = '33333333-3333-4333-8333-333333333333'
const ACTION_ID = '44444444-4444-4444-8444-444444444444'
const VIDEO_URL = 'https://www.youtube.com/watch?v=abc123'

type Row = Record<string, unknown>
const items = new Map<string, Row>()

function itemsTable() {
  const filters: Array<[string, unknown]> = []
  let patch: Row | null = null
  const matches = () => [...items.values()].filter((row) => filters.every(([k, v]) => row[k] === v))
  const query: any = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      filters.push([key, value])
      return query
    },
    update: (values: Row) => {
      patch = values
      return query
    },
    maybeSingle: async () => ({ data: matches()[0] ?? null, error: null }),
    insert: async (row: Row | Row[]) => {
      for (const r of Array.isArray(row) ? row : [row]) items.set(ITEM_ID, { id: ITEM_ID, ...r })
      return { error: null }
    },
    then: (resolve: (value: unknown) => unknown) => {
      if (patch) for (const row of matches()) Object.assign(row, patch)
      return Promise.resolve({ error: null }).then(resolve)
    },
  }
  return query
}

const userDb = {
  auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
  from: (table: string) => {
    if (table === 'youtube_summary_job_items') return itemsTable()
    if (table === 'youtube_summary_jobs') {
      return { insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'job1' }, error: null }) }) }) }
    }
    throw new Error(`unexpected table ${table}`)
  },
}
const adminDb = {
  from: (table: string) => {
    if (table === 'youtube_summary_job_items') return itemsTable()
    throw new Error(`unexpected table ${table}`)
  },
}

const mockCreateMeetingFromTranscript = vi.fn()

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => userDb }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => adminDb }))
vi.mock('@/lib/billing/mediaEntitlements', () => ({
  evaluateMediaGate: async () => ({
    ok: true, decision: 'allowed', reasonCode: 'PLAN_OK', queueTier: 'pro', availableAfter: null, estimatedReadyAt: null,
  }),
  consumeMediaUsage: async () => undefined,
}))
vi.mock('@/lib/meetings/youtubeSummary', () => ({
  createMeetingFromTranscript: (...args: unknown[]) => mockCreateMeetingFromTranscript(...args),
}))
vi.mock('@/lib/meetings/youtubeWorkerAuth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/meetings/youtubeWorkerAuth')>()),
  triggerYouTubeWorker: async () => undefined,
}))

import { POST as summarize } from '@/app/api/meetings/youtube/summary/route'
import { POST as captions } from './captions/route'

const savedEnv = { ...process.env }
let supadataCalls = 0
let supadataAnswer: () => Response

function stubFetch() {
  supadataCalls = 0
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input)
    if (url.startsWith('https://api.supadata.ai/')) {
      supadataCalls += 1
      return supadataAnswer()
    }
    if (url.startsWith('https://www.youtube.com/youtubei/v1/player')) {
      // No cookie: YouTube's bot check, as in production.
      return new Response(JSON.stringify({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in' } }), { status: 200 })
    }
    throw new Error(`unexpected fetch ${url}`)
  }))
}

const noCaptions = () => new Response(null, { status: 206 })
const captioned = () => new Response(JSON.stringify({ content: [{ text: 'Hello' }, { text: 'world' }], lang: 'en' }), { status: 200 })

function summaryRequest() {
  return new Request('http://localhost/api/meetings/youtube/summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ intent: 'summarize_youtube', action_id: ACTION_ID, url: VIDEO_URL }),
  })
}

function captionsRequest(body: Record<string, unknown> = { url: VIDEO_URL, item_id: ITEM_ID }) {
  return new Request('http://localhost/api/internal/youtube-worker/captions', {
    method: 'POST',
    headers: { Authorization: 'Bearer worker-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** What the claim RPC leaves behind for the worker. */
function claim() {
  const row = items.get(ITEM_ID)!
  row.status = 'processing'
}

beforeEach(() => {
  items.clear()
  vi.clearAllMocks()
  process.env.FEATURE_VIDEO_SUMMARIES = 'true'
  process.env.SUPADATA_API_KEY = 'test-key'
  process.env.YOUTUBE_WORKER_SECRET = 'worker-secret'
  delete process.env.YOUTUBE_INNERTUBE_COOKIE
  mockCreateMeetingFromTranscript.mockResolvedValue({ meetingId: 'm1', segmentCount: 1 })
  stubFetch()
})

afterEach(() => {
  vi.unstubAllGlobals()
  process.env = { ...savedEnv }
})

describe('one Supadata request per captionless video (MTG-015)', () => {
  it('TC-YT-SUP-ONCE-01: a captionless single video is asked once across the summary route and the worker', async () => {
    supadataAnswer = noCaptions

    const queued = await summarize(summaryRequest())
    expect(queued.status).toBe(202)
    expect(supadataCalls).toBe(1)
    expect(items.get(ITEM_ID)?.ingestion_method).toBe('supadata_no_captions')

    claim()
    const response = await captions(captionsRequest())
    expect(response.status).toBe(404) // worker goes to the audio path
    expect(supadataCalls).toBe(1)
  })

  it('TC-YT-SUP-ONCE-02: a captionless playlist item is asked once, even when re-claimed after a lost lease', async () => {
    supadataAnswer = noCaptions
    items.set(ITEM_ID, { id: ITEM_ID, video_id: 'abc123', video_url: VIDEO_URL, status: 'processing' })

    expect((await captions(captionsRequest())).status).toBe(404)
    expect(supadataCalls).toBe(1)
    expect(items.get(ITEM_ID)?.ingestion_method).toBe('supadata_no_captions')

    // The worker died; the claim RPC hands the same item out again.
    expect((await captions(captionsRequest())).status).toBe(404)
    expect(supadataCalls).toBe(1)
  })

  it('TC-YT-SUP-ONCE-03: a captioned single video is summarised from one Supadata request', async () => {
    supadataAnswer = captioned

    const response = await summarize(summaryRequest())
    expect(response.status).toBe(200)
    expect((await response.json()).code).toBe('YOUTUBE_SUMMARY_OK')
    expect(supadataCalls).toBe(1)
    expect(mockCreateMeetingFromTranscript).toHaveBeenCalledWith(expect.objectContaining({ transcript: 'Hello world' }))
    expect(items.size).toBe(0)
  })

  it('TC-YT-SUP-ONCE-04: a captioned playlist item still gets its captions from the worker route', async () => {
    supadataAnswer = captioned
    items.set(ITEM_ID, { id: ITEM_ID, video_id: 'abc123', video_url: VIDEO_URL, status: 'processing' })

    const response = await captions(captionsRequest())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ transcript: 'Hello world', ingestion_method: 'captions' })
    expect(supadataCalls).toBe(1)
    expect(items.get(ITEM_ID)?.ingestion_method).toBeUndefined()
  })

  it('TC-YT-SUP-ONCE-05: only "no captions" is reused; a rate-limited Supadata is asked again by the worker', async () => {
    supadataAnswer = () => new Response(null, { status: 429 })

    expect((await summarize(summaryRequest())).status).toBe(202)
    expect(items.get(ITEM_ID)?.ingestion_method).toBeUndefined()

    claim()
    supadataAnswer = captioned
    const response = await captions(captionsRequest())
    expect(response.status).toBe(200)
    expect(supadataCalls).toBe(2)
  })
})
