/**
 * The parts of video summarization that are logic rather than layout.
 *
 * Two of them, both extracted because they were bugs waiting inside a render
 * function.
 *
 * The first is failure wording. `MTG-005` requires every attempt to reach a
 * terminal, visible outcome with a precise reason — "no captions", "download
 * failed", "invalid URL" are different problems with different fixes, and
 * collapsing them into "could not summarize" tells the user nothing they can
 * act on.
 *
 * The second is job persistence. A queued playlist is durable on the server —
 * `youtube_summary_jobs` with a lease and a worker — but the id lived only in
 * component state, so leaving the page lost all trace of a job that was still
 * running. The user saw the progress line vanish and had no way to tell a
 * finished job from a dropped one.
 */

export type VideoSummaryJob = {
  id: string
  status: string
  total_items: number
  processed_items: number
  succeeded_items: number
  failed_items: number
  last_error?: string | null
}

const JOB_STORAGE_KEY = 'scholarcal.videos.playlist_job'

/** Job states after which polling should stop. */
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled'])

export function isTerminalJobStatus(status: string | null | undefined): boolean {
  return TERMINAL_STATUSES.has(String(status ?? '').toLowerCase())
}

/**
 * A message the user can act on, per failure code.
 *
 * `fallback` carries the server's own wording, which is preferred over a
 * generic string whenever the code is one we do not recognise.
 */
export function describeYouTubeFailure(code: string | undefined, fallback?: string): string {
  switch (code) {
    case 'YOUTUBE_TRANSCRIPT_UNAVAILABLE':
      return 'No accessible captions were found for this video, and fallback transcription is unavailable right now.'
    case 'YOUTUBE_TRANSCRIPT_BLOCKED':
      return 'YouTube is blocking automated transcript access for this video right now. We are working on restoring it.'
    case 'YOUTUBE_VIDEO_UNAVAILABLE':
      return 'That video is private, removed, or unavailable in this region.'
    case 'YOUTUBE_TRANSCRIPT_NETWORK':
      return 'Could not reach YouTube to read the captions. Please try again in a moment.'
    case 'YOUTUBE_FALLBACK_DOWNLOAD_FAILED':
      return 'Video captions were unavailable and fallback audio extraction failed. Please try another video or upload audio directly.'
    case 'YOUTUBE_FALLBACK_TRANSCRIBE_FAILED':
      return 'Fallback audio transcription failed. Please retry shortly.'
    case 'YOUTUBE_INVALID_URL':
      return 'Please paste a valid YouTube URL.'
    case 'USAGE_LIMIT_REACHED':
      return 'You have reached your video summary limit for this period.'
    default:
      return fallback?.trim() || 'Could not summarize this YouTube video.'
  }
}

/**
 * The id of a job left running when the page was closed.
 *
 * Only the id is trusted from storage — everything else is re-read from the
 * server, because a remembered count is a claim about work that has continued
 * without us.
 */
export function readPersistedJobId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(JOB_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { id?: unknown }
    return typeof parsed.id === 'string' && parsed.id.length > 0 ? parsed.id : null
  } catch {
    return null
  }
}

export function persistJobId(jobId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(JOB_STORAGE_KEY, JSON.stringify({ id: jobId }))
  } catch { /* resuming is a convenience, not a requirement */ }
}

export function clearPersistedJobId(): void {
  if (typeof window === 'undefined') return
  try { window.localStorage.removeItem(JOB_STORAGE_KEY) } catch { /* nothing to clean up */ }
}

/** One video inside a job, as returned by GET /api/meetings/youtube/playlist/summary/[jobId]. */
export type VideoSummaryJobItem = {
  video_id: string
  title?: string | null
  status: string
  meeting_id?: string | null
  error?: string | null
}

export type VideoItemProgress = {
  key: string
  title: string
  state: 'queued' | 'processing' | 'completed' | 'failed'
  label: string
  /** Why the item failed, in the server's words. Only set for failed items. */
  reason: string | null
  meetingId: string | null
}

const ITEM_LABELS: Record<VideoItemProgress['state'], string> = {
  queued: 'Waiting',
  processing: 'Transcribing',
  completed: 'Summarized',
  failed: 'Failed',
}

/** Per-video progress lines, in queue order, with a failure reason for each failed item. */
export function describeJobItems(items: readonly VideoSummaryJobItem[] | null | undefined): VideoItemProgress[] {
  return (items ?? []).map((item, index) => {
    const raw = String(item.status ?? '').toLowerCase()
    const state: VideoItemProgress['state'] = raw === 'completed' || raw === 'failed' || raw === 'processing' ? raw : 'queued'
    const title = item.title?.trim() || item.video_id || `Video ${index + 1}`
    return {
      key: `${item.video_id || 'item'}-${index}`,
      title,
      state,
      label: ITEM_LABELS[state],
      reason: state === 'failed' ? (item.error?.trim() || 'No reason was recorded for this failure.') : null,
      meetingId: state === 'completed' ? item.meeting_id ?? null : null,
    }
  })
}

/** One line describing where a job has got to. */
export function describeJobProgress(job: VideoSummaryJob): string {
  const parts = [
    `Job ${job.id.slice(0, 8)}…`,
    job.status,
    `${job.processed_items}/${job.total_items || '?'} processed`,
  ]
  if (job.succeeded_items > 0) parts.push(`${job.succeeded_items} summarized`)
  if (job.failed_items > 0) parts.push(`${job.failed_items} failed`)
  return parts.join(' · ')
}
