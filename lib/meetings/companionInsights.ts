import type { InsightMode } from './insightModes'

export type CompanionInsights = { topics: string[]; action_items: string[]; questions: string[] }
export type CompanionSegment = { segment_index: number; text: string }

/**
 * The longest a real capture can still be running: the recorder's 3-hour
 * auto-stop plus slack for a slow finalize. A `recording` row older than this
 * is an orphan (a closed tab, a crashed extension) that only the stale-session
 * sweep will settle, and following it showed "Waiting for transcript…"
 * forever (MTG-025).
 */
export const COMPANION_MEETING_MAX_AGE_MS = (3 * 60 + 15) * 60 * 1000

/**
 * How long a `recording` row may go without new audio or transcript before the companion
 * stops treating it as live. Clients upload at least once a minute while
 * capturing; five minutes allows for a slow network and a phone briefly locked.
 */
export const COMPANION_MEETING_IDLE_MS = 5 * 60 * 1000

export async function findCompanionMeeting(signal: AbortSignal, request = fetch, now = Date.now()): Promise<string | null> {
  const response = await request('/api/meetings?status=recording&limit=1', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Could not check active meetings')
  const { data } = await response.json()
  const meeting = Array.isArray(data) ? data[0] : null
  if (meeting?.status !== 'recording' || typeof meeting.id !== 'string') return null
  const startedAt = typeof meeting.started_at === 'string' ? Date.parse(meeting.started_at) : Number.NaN
  if (Number.isFinite(startedAt) && now - startedAt > COMPANION_MEETING_MAX_AGE_MS) return null
  // A finished meeting whose row never left `recording` stops receiving audio
  // and transcript. Only applied when the server reported it; older servers
  // omit the field.
  if ('last_activity_at' in meeting) {
    const lastActivity = typeof meeting.last_activity_at === 'string' ? Date.parse(meeting.last_activity_at) : startedAt
    if (Number.isFinite(lastActivity) && now - lastActivity > COMPANION_MEETING_IDLE_MS) return null
  }
  return meeting.id
}

export async function readCompanionTranscript(meetingId: string, after: number, signal: AbortSignal, request = fetch): Promise<CompanionSegment[]> {
  const response = await request('/api/meetings/' + encodeURIComponent(meetingId) + '/transcript?after_index=' + after, {
    signal, cache: 'no-store',
  })
  if (!response.ok) return []
  const { data } = await response.json() as { data: CompanionSegment[] }
  return data
}

export async function readCompanionInsights(meetingId: string, segments: CompanionSegment[], mode: InsightMode, signal: AbortSignal, request = fetch): Promise<CompanionInsights | null> {
  const result = await request('/api/meetings/' + encodeURIComponent(meetingId) + '/insights', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, transcript_text: segments.map(segment => segment.text).join(' ').slice(-6000) }),
  })
  if (!result.ok) return null
  const { insights } = await result.json() as { insights: CompanionInsights }
  return insights
}
