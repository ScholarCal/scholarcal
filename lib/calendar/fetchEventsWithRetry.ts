/**
 * One way to ask for calendar events, so a blip does not empty the calendar.
 *
 * Every view (month, week, day, the events panel, the dashboard) used to call
 * fetch directly and turn any failure into "Failed to load events" with the
 * reason thrown away: a single 500 while a dev route recompiled, or one dropped
 * request, left the grid empty until the user navigated away and back, and
 * nobody could tell from the message what had happened.
 *
 * Transient failures are retried; a failure that survives carries the status
 * and the server's own words so the toast can say something useful.
 */

export class EventsRequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly attempts: number,
  ) {
    super(message)
    this.name = 'EventsRequestError'
  }
}

/** 408/429 and 5xx are worth another try; 4xx (auth, bad range) are not. */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

export function describeEventsFailure(status: number | null, body: string): string {
  if (status === 401 || status === 403) return 'Your session expired. Sign in again to see your calendar.'
  if (status === null) return 'Could not reach ScholarCal. Check your connection — the calendar will retry.'
  if (status === 429) return 'ScholarCal is rate limiting this device. Give it a moment.'
  if (status >= 500) return `ScholarCal could not load your events (server error ${status}).`
  const detail = body.trim().slice(0, 140)
  return detail ? `Could not load your events: ${detail}` : `Could not load your events (${status}).`
}

export type FetchEventsOptions = {
  attempts?: number
  /** Backoff before each retry, in ms. */
  delayMs?: (attempt: number) => number
  sleep?: (ms: number) => Promise<void>
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}

export async function fetchEventsJson<T>(url: string, options: FetchEventsOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3)
  const delayMs = options.delayMs ?? ((attempt) => 250 * 2 ** (attempt - 1))
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const doFetch = options.fetchImpl ?? fetch

  let lastStatus: number | null = null
  let lastBody = ''

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await doFetch(url, { credentials: 'include', signal: options.signal })
      if (response.ok) return (await response.json()) as T

      lastStatus = response.status
      lastBody = await response.text().catch(() => '')
      if (!isRetryableStatus(response.status) || attempt === attempts) {
        throw new EventsRequestError(describeEventsFailure(lastStatus, lastBody), lastStatus, attempt)
      }
    } catch (error) {
      // A cancelled request is the caller moving on, not a failure to report.
      if (error instanceof DOMException && error.name === 'AbortError') throw error
      if (error instanceof EventsRequestError) throw error
      lastStatus = null
      lastBody = error instanceof Error ? error.message : String(error)
      if (attempt === attempts) {
        throw new EventsRequestError(describeEventsFailure(null, lastBody), null, attempt)
      }
    }

    await sleep(delayMs(attempt))
  }

  throw new EventsRequestError(describeEventsFailure(lastStatus, lastBody), lastStatus, attempts)
}

/** The reason a load failed, in words a user can act on. */
export function eventsFailureMessage(error: unknown): string {
  if (error instanceof EventsRequestError) return error.message
  return describeEventsFailure(null, error instanceof Error ? error.message : String(error))
}
