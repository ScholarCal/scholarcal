import { afterEach, describe, expect, it, vi } from 'vitest'

import { isYouTubeWorkerAuthorized, triggerYouTubeWorker } from './youtubeWorkerAuth'

const originalUrl = process.env.YOUTUBE_WORKER_URL
const originalSecret = process.env.YOUTUBE_WORKER_SECRET

afterEach(() => {
  vi.unstubAllGlobals()
  if (originalUrl === undefined) delete process.env.YOUTUBE_WORKER_URL
  else process.env.YOUTUBE_WORKER_URL = originalUrl
  if (originalSecret === undefined) delete process.env.YOUTUBE_WORKER_SECRET
  else process.env.YOUTUBE_WORKER_SECRET = originalSecret
})

describe('YouTube worker authentication', () => {
  it('requires an exact bearer secret', () => {
    process.env.YOUTUBE_WORKER_SECRET = 'worker-secret'

    expect(isYouTubeWorkerAuthorized(new Request('http://localhost', {
      headers: { Authorization: 'Bearer worker-secret' },
    }))).toBe(true)
    expect(isYouTubeWorkerAuthorized(new Request('http://localhost', {
      headers: { Authorization: 'Bearer wrong-secret' },
    }))).toBe(false)
    expect(isYouTubeWorkerAuthorized(new Request('http://localhost'))).toBe(false)
  })

  it('kicks one leased item without surfacing a best-effort network failure', async () => {
    process.env.YOUTUBE_WORKER_URL = 'https://youtube-worker.example/'
    process.env.YOUTUBE_WORKER_SECRET = 'worker-secret'
    const fetchMock = vi.fn().mockRejectedValue(new Error('temporary outage'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(triggerYouTubeWorker()).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledWith(
      'https://youtube-worker.example/run',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ max_items: 1 }),
        headers: expect.objectContaining({ Authorization: 'Bearer worker-secret' }),
      }),
    )
  })
})
