import { timingSafeEqual } from 'node:crypto'

export function isYouTubeWorkerAuthorized(request: Request): boolean {
  const expected = process.env.YOUTUBE_WORKER_SECRET?.trim()
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim()
  if (!expected || !supplied) return false
  const expectedBytes = Buffer.from(expected)
  const suppliedBytes = Buffer.from(supplied)
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes)
}

export async function triggerYouTubeWorker(): Promise<void> {
  const url = process.env.YOUTUBE_WORKER_URL?.trim()
  const secret = process.env.YOUTUBE_WORKER_SECRET?.trim()
  if (!url || !secret) return
  await fetch(`${url.replace(/\/$/, '')}/run`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    // A video can consume most of a Cloud Run request timeout. Scheduler can
    // safely fan out subsequent claims because each item has an atomic lease.
    body: JSON.stringify({ max_items: 1 }),
    signal: AbortSignal.timeout(8_000),
  }).catch((error) => {
    console.warn('[meetings.youtube.worker] kickoff failed; durable job remains queued', {
      error: error instanceof Error ? error.message : String(error),
    })
  })
}
