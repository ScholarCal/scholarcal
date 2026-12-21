/**
 * The concrete transcript sources, in the order they are tried.
 *
 * Each one classifies its own failure rather than throwing, so the resolver can
 * tell "this video has no captions" apart from "YouTube refused us" — a
 * distinction the old single-endpoint code could not make, which is why a
 * platform-wide block surfaced as a generic error.
 */

import type { DeclineReason, SourceOutcome, TranscriptSource, VideoRef } from './types'

const REQUEST_TIMEOUT_MS = 10_000
const SUPADATA_TIMEOUT_MS = 20_000
/** Upper bound on polling an asynchronous Supadata job, kept inside a serverless request. */
const SUPADATA_POLL_BUDGET_MS = 30_000

type CaptionPayload = { events?: Array<{ segs?: Array<{ utf8?: string }> }> }

function joinCaptionEvents(events: Array<{ segs?: Array<{ utf8?: string }> }>): string {
  return events
    .flatMap((event) => event.segs ?? [])
    .map((segment) => String(segment.utf8 ?? '').replace(/\n/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .trim()
}

type BodyBearing = { text?: () => Promise<string>; json?: () => Promise<unknown> }

/**
 * Reads a caption response, distinguishing "YouTube sent nothing at all" from
 * "YouTube sent a document with no cues".
 *
 * The empty-body case is the whole point: it is how the deprecated endpoint now
 * answers, and reading it as "this video has no captions" is what made a
 * platform-wide block look like a property of the video.
 */
async function readCaptionBody(response: BodyBearing): Promise<{ empty: boolean; transcript: string }> {
  if (typeof response.text === 'function') {
    const body = await response.text().catch(() => '')
    if (!body.trim()) return { empty: true, transcript: '' }
    try {
      const data = JSON.parse(body) as CaptionPayload | null
      return { empty: false, transcript: joinCaptionEvents(data?.events ?? []) }
    } catch {
      return { empty: false, transcript: '' }
    }
  }
  if (typeof response.json === 'function') {
    const data = await response.json().catch(() => null) as CaptionPayload | null
    if (!data) return { empty: true, transcript: '' }
    return { empty: false, transcript: joinCaptionEvents(data.events ?? []) }
  }
  return { empty: true, transcript: '' }
}

/**
 * YouTube's public `timedtext` endpoint.
 *
 * It served this feature until YouTube stopped answering unauthenticated
 * requests. It now returns HTTP 200 with a zero-length body for every video,
 * captioned or not — which is why an empty 200 is read as `blocked` and not as
 * "no captions". No longer part of `defaultTranscriptSources()`: it fails from
 * every IP, residential included. Kept exported for callers that inject it.
 */
export class TimedTextSource implements TranscriptSource {
  readonly id = 'timedtext'

  private static readonly CANDIDATES = [
    { lang: 'en', kind: undefined },
    { lang: 'en', kind: 'asr' },
    { lang: 'en-US', kind: undefined },
    { lang: 'en-US', kind: 'asr' },
    { lang: '', kind: undefined },
    { lang: '', kind: 'asr' },
  ] as const

  async fetch(video: VideoRef): Promise<SourceOutcome> {
    let sawEmptyOk = false
    let networkDetail: string | undefined

    for (const { lang, kind } of TimedTextSource.CANDIDATES) {
      const params = new URLSearchParams({ v: video.videoId, fmt: 'json3' })
      if (lang) params.set('lang', lang)
      if (kind) params.set('kind', kind)

      const response = await globalThis.fetch(`https://www.youtube.com/api/timedtext?${params}`, {
        headers: { accept: 'application/json,text/plain,*/*' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }).catch((error: unknown) => {
        networkDetail = error instanceof Error ? error.message : String(error)
        return null
      })

      if (!response) continue
      if (response.status === 404 || response.status === 410) continue
      if (response.status === 403 || response.status === 429) {
        return { ok: false, reason: 'blocked', detail: `timedtext HTTP ${response.status}` }
      }
      if (!response.ok) continue

      const { empty, transcript } = await readCaptionBody(response)
      if (empty) {
        // The signature of the deprecation: a successful response with nothing in it.
        sawEmptyOk = true
        continue
      }
      if (transcript.length > 0) {
        return { ok: true, transcript, language: lang || kind || 'auto' }
      }
    }

    if (sawEmptyOk) {
      return {
        ok: false,
        reason: 'blocked',
        detail: 'timedtext answered 200 with an empty body for every language',
      }
    }
    if (networkDetail) return { ok: false, reason: 'network', detail: networkDetail }
    return { ok: false, reason: 'no_captions' }
  }
}

type CaptionTrack = { baseUrl?: string; languageCode?: string; kind?: string }

/**
 * The caption tracks listed in YouTube's own player response.
 *
 * Unlike `timedtext`, the URLs here carry the signature parameters YouTube now
 * requires, so this is the route that still works once the request is trusted —
 * which is what `YOUTUBE_INNERTUBE_COOKIE` supplies. Without that cookie the
 * player answers `UNPLAYABLE` with no tracks, reported here as `blocked`.
 */
export class InnerTubePlayerSource implements TranscriptSource {
  readonly id = 'innertube'

  constructor(private readonly cookie = process.env.YOUTUBE_INNERTUBE_COOKIE?.trim() ?? '') {}

  async fetch(video: VideoRef): Promise<SourceOutcome> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    }
    if (this.cookie) headers.cookie = this.cookie

    const response = await globalThis.fetch('https://www.youtube.com/youtubei/v1/player', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: '2.20240726.00.00', hl: 'en' } },
        videoId: video.videoId,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch((error: unknown) => {
      return { networkError: error instanceof Error ? error.message : String(error) } as const
    })

    if (!response) return { ok: false, reason: 'network', detail: 'no response from the player endpoint' }
    if ('networkError' in response) return { ok: false, reason: 'network', detail: response.networkError }
    if (!response.ok) return { ok: false, reason: 'blocked', detail: `player HTTP ${response.status}` }

    const payload = await response.json().catch(() => null) as {
      playabilityStatus?: { status?: string; reason?: string }
      captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } }
    } | null

    const status = payload?.playabilityStatus?.status
    const tracks = payload?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []

    if (tracks.length === 0) {
      if (status && status !== 'OK') {
        // "UNPLAYABLE" from a server with no session is the bot check, not a
        // statement about the video — a signed-in browser plays it fine.
        const reason = this.cookie ? 'unavailable' : 'blocked'
        return { ok: false, reason, detail: `player ${status}: ${payload?.playabilityStatus?.reason ?? ''}`.trim() }
      }
      return { ok: false, reason: 'no_captions' }
    }

    const track = tracks.find((candidate) => candidate.languageCode?.startsWith('en'))
      ?? tracks.find((candidate) => candidate.kind !== 'asr')
      ?? tracks[0]
    if (!track?.baseUrl) return { ok: false, reason: 'no_captions' }

    const captionResponse = await globalThis.fetch(`${track.baseUrl}&fmt=json3`, {
      headers: { accept: 'application/json,text/plain,*/*', ...(this.cookie ? { cookie: this.cookie } : {}) },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch(() => null)

    if (!captionResponse?.ok) return { ok: false, reason: 'blocked', detail: 'caption track fetch refused' }

    const { empty, transcript } = await readCaptionBody(captionResponse)
    if (empty) return { ok: false, reason: 'blocked', detail: 'caption track returned an empty body' }
    if (!transcript) return { ok: false, reason: 'no_captions' }
    return { ok: true, transcript, language: track.languageCode ?? 'auto' }
  }
}

type SupadataSegment = { text?: string; offset?: number; duration?: number; lang?: string }
type SupadataBody = {
  content?: string | SupadataSegment[]
  lang?: string
  jobId?: string
  status?: string
  error?: unknown
  message?: string
}

export type SupadataOptions = {
  /** Per-request timeout. */
  requestTimeoutMs?: number
  /** Total time allowed for polling an asynchronous (HTTP 202) job. */
  pollBudgetMs?: number
  pollIntervalMs?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** A Supadata result with the detail the smoke script reports (never the key). */
export type SupadataResult =
  | { ok: true; transcript: string; language: string; segmentCount: number; billableRequests: number | null }
  | { ok: false; reason: DeclineReason; detail?: string; billableRequests: number | null }

const SUPADATA_BASE_URL = 'https://api.supadata.ai/v1'

function billable(response: Response): number | null {
  const raw = response.headers?.get?.('x-billable-requests')
  if (raw == null || raw === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

function supadataDeclineFor(status: number): { reason: DeclineReason; detail: string } {
  // 206 is Supadata's "Transcript Unavailable": the video exists, it has no captions.
  if (status === 206) return { reason: 'no_captions', detail: 'supadata 206: no transcript for this video' }
  // Our account cannot be served right now (bad key, plan, credits, rate limit).
  // Another source — or the worker's audio path — may still succeed.
  if (status === 401 || status === 402 || status === 429) return { reason: 'blocked', detail: `supadata HTTP ${status}` }
  // Supadata documents 403 as "video requires authentication or is restricted".
  // Signed-in extraction on the worker can still read some of those, so it is
  // reported as blocked (fallback-eligible) rather than unavailable.
  if (status === 403) return { reason: 'blocked', detail: 'supadata HTTP 403: video requires sign-in or is restricted' }
  if (status === 404) return { reason: 'unavailable', detail: 'supadata 404: video does not exist or is private' }
  return { reason: 'network', detail: `supadata HTTP ${status}` }
}

function isTranscriptBody(body: SupadataBody | null): body is SupadataBody {
  return body !== null && typeof body === 'object' && (typeof body.content === 'string' || Array.isArray(body.content))
}

function joinSupadataContent(content: SupadataBody['content']): { transcript: string; segmentCount: number } {
  if (typeof content === 'string') {
    const transcript = content.replace(/\s+/g, ' ').trim()
    return { transcript, segmentCount: transcript ? 1 : 0 }
  }
  const segments = Array.isArray(content) ? content : []
  const texts = segments
    .map((segment) => String(segment?.text ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  return { transcript: texts.join(' ').trim(), segmentCount: texts.length }
}

/**
 * Supadata's hosted transcript API (https://docs.supadata.ai/get-transcript).
 *
 * YouTube refuses anonymous caption reads from every IP we control, so the
 * captions are read through a provider that maintains that access. `mode=native`
 * returns only existing captions (1 credit) and never pays for AI generation;
 * a video with no captions answers 206 and falls through to the worker's audio
 * path. Long requests can come back as 202 + job id, which is polled within a
 * bounded budget.
 */
export class SupadataSource implements TranscriptSource {
  readonly id = 'supadata'

  private readonly requestTimeoutMs: number
  private readonly pollBudgetMs: number
  private readonly pollIntervalMs: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number

  constructor(
    private readonly apiKey = process.env.SUPADATA_API_KEY?.trim() ?? '',
    options: SupadataOptions = {},
  ) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? SUPADATA_TIMEOUT_MS
    this.pollBudgetMs = options.pollBudgetMs ?? SUPADATA_POLL_BUDGET_MS
    this.pollIntervalMs = options.pollIntervalMs ?? 1_000
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = options.now ?? (() => Date.now())
  }

  private async get(path: string, timeoutMs = this.requestTimeoutMs): Promise<Response | { networkError: string }> {
    return globalThis.fetch(`${SUPADATA_BASE_URL}${path}`, {
      headers: { 'x-api-key': this.apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((error: unknown) => ({ networkError: error instanceof Error ? error.name || 'fetch failed' : 'fetch failed' }))
  }

  async fetchDetailed(video: VideoRef): Promise<SupadataResult> {
    if (!this.apiKey) return { ok: false, reason: 'not_configured', detail: 'SUPADATA_API_KEY is not set', billableRequests: null }

    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(video.videoId)}`
    const params = new URLSearchParams({ url: watchUrl, mode: 'native' })
    const response = await this.get(`/transcript?${params}`)
    if ('networkError' in response) {
      return { ok: false, reason: 'network', detail: `supadata request failed (${response.networkError})`, billableRequests: null }
    }
    const credits = billable(response)

    if (response.status === 200) {
      const body = await response.json().catch(() => null) as SupadataBody | null
      // A body that failed to download or decode says nothing about captions.
      // Only a decoded, empty transcript is "no captions": that answer is
      // recorded on the queue item and stops the worker asking Supadata again.
      if (!isTranscriptBody(body)) {
        return { ok: false, reason: 'network', detail: 'supadata 200 with an unreadable body', billableRequests: credits }
      }
      const { transcript, segmentCount } = joinSupadataContent(body.content)
      if (!transcript) return { ok: false, reason: 'no_captions', detail: 'supadata returned an empty transcript', billableRequests: credits }
      return { ok: true, transcript, language: body?.lang || 'auto', segmentCount, billableRequests: credits }
    }

    if (response.status === 202) {
      const body = await response.json().catch(() => null) as SupadataBody | null
      const jobId = typeof body?.jobId === 'string' ? body.jobId : ''
      if (!jobId) return { ok: false, reason: 'network', detail: 'supadata 202 without a job id', billableRequests: credits }
      return this.pollJob(jobId, credits)
    }

    return { ok: false, ...supadataDeclineFor(response.status), billableRequests: credits }
  }

  private async pollJob(jobId: string, credits: number | null): Promise<SupadataResult> {
    const deadline = this.now() + this.pollBudgetMs
    // Sleep and each request are both capped by the time left, so polling
    // never outlives its budget by a request timeout.
    while (this.now() < deadline) {
      await this.sleep(Math.min(this.pollIntervalMs, deadline - this.now()))
      const remaining = deadline - this.now()
      if (remaining <= 0) break
      const response = await this.get(`/transcript/${encodeURIComponent(jobId)}`, Math.min(this.requestTimeoutMs, remaining))
      if ('networkError' in response) continue
      if (response.status !== 200) {
        if (response.status === 404) return { ok: false, reason: 'network', detail: 'supadata job expired', billableRequests: credits }
        return { ok: false, ...supadataDeclineFor(response.status), billableRequests: credits }
      }
      const body = await response.json().catch(() => null) as SupadataBody | null
      const status = String(body?.status ?? '')
      if (status === 'completed') {
        const { transcript, segmentCount } = joinSupadataContent(body?.content)
        if (!transcript) return { ok: false, reason: 'no_captions', detail: 'supadata job returned no transcript', billableRequests: credits }
        return { ok: true, transcript, language: body?.lang || 'auto', segmentCount, billableRequests: credits }
      }
      if (status === 'failed') {
        return { ok: false, reason: 'no_captions', detail: 'supadata job failed', billableRequests: credits }
      }
    }
    return {
      ok: false,
      reason: 'network',
      detail: `supadata job did not finish within ${Math.round(this.pollBudgetMs / 1000)}s`,
      billableRequests: credits,
    }
  }

  async fetch(video: VideoRef): Promise<SourceOutcome> {
    const result = await this.fetchDetailed(video)
    if (result.ok) return { ok: true, transcript: result.transcript, language: result.language }
    return { ok: false, reason: result.reason, detail: result.detail }
  }
}

/**
 * The chain used in production, most direct first.
 *
 * Supadata leads whenever SUPADATA_API_KEY is set. `TimedTextSource` is not in
 * the chain: YouTube answers it with an empty 200 for every video.
 */
export function defaultTranscriptSources(env: Record<string, string | undefined> = process.env): TranscriptSource[] {
  const sources: TranscriptSource[] = []
  const supadataKey = env.SUPADATA_API_KEY?.trim()
  if (supadataKey) sources.push(new SupadataSource(supadataKey))
  sources.push(new InnerTubePlayerSource())
  return sources
}
