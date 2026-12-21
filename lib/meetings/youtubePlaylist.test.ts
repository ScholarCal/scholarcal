import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { extractPlaylistId, fetchPlaylistVideos } from './youtubePlaylist'

const fetchMock = vi.fn()
const KEY = 'test-data-api-key'

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function item(videoId: string, title = `Video ${videoId}`) {
  return { snippet: { title, resourceId: { videoId } }, contentDetails: { videoId } }
}

function page(items: unknown[], nextPageToken?: string) {
  return { ok: true, status: 200, json: () => Promise.resolve({ items, ...(nextPageToken ? { nextPageToken } : {}) }) }
}

function apiError(status: number, reason: string) {
  return {
    ok: false,
    status,
    json: () => Promise.resolve({ error: { code: status, message: `the key ${KEY} is bad`, errors: [{ reason }] } }),
  }
}

describe('extractPlaylistId (TC-MTG-YTPL-URL)', () => {
  it('TC-MTG-YTPL-URL-01: accepts playlist?list= and watch?v=..&list= URLs', () => {
    expect(extractPlaylistId('https://www.youtube.com/playlist?list=PLabc')).toBe('PLabc')
    expect(extractPlaylistId('https://www.youtube.com/watch?v=xyz&list=PLdef&index=3')).toBe('PLdef')
  })

  it('TC-MTG-YTPL-URL-02: rejects a URL without a list parameter', () => {
    expect(() => extractPlaylistId('https://www.youtube.com/watch?v=xyz')).toThrow(/Invalid YouTube playlist URL/)
  })
})

describe('fetchPlaylistVideos via the Data API (MTG-014)', () => {
  it('TC-MTG-YTPL-API-01: calls playlistItems.list with snippet,contentDetails, 50 per page, and the key', async () => {
    fetchMock.mockResolvedValueOnce(page([item('a'), item('b')]))

    const result = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, KEY)

    expect(result.playlistId).toBe('PL1')
    expect(result.videos.map((v) => v.videoId)).toEqual(['a', 'b'])
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.origin + url.pathname).toBe('https://www.googleapis.com/youtube/v3/playlistItems')
    expect(url.searchParams.get('part')).toBe('snippet,contentDetails')
    expect(url.searchParams.get('maxResults')).toBe('50')
    expect(url.searchParams.get('playlistId')).toBe('PL1')
    expect(url.searchParams.get('key')).toBe(KEY)
  })

  it('TC-MTG-YTPL-API-02: paginates with pageToken until max_items is reached', async () => {
    const first = Array.from({ length: 50 }, (_, i) => item(`p1-${i}`, i < 45 ? 'Private video' : `ok ${i}`))
    const second = Array.from({ length: 50 }, (_, i) => item(`p2-${i}`))
    fetchMock
      .mockResolvedValueOnce(page(first, 'TOKEN2'))
      .mockResolvedValueOnce(page(second, 'TOKEN3'))

    const result = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, KEY)

    expect(result.videos).toHaveLength(10)
    expect(result.videos.slice(0, 5).map((v) => v.videoId)).toEqual(['p1-45', 'p1-46', 'p1-47', 'p1-48', 'p1-49'])
    expect(result.videos[5].videoId).toBe('p2-0')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get('pageToken')).toBe('TOKEN2')
  })

  it('TC-MTG-YTPL-API-03: returns more than the 15 entries the RSS feed is capped at', async () => {
    fetchMock.mockResolvedValueOnce(page(Array.from({ length: 30 }, (_, i) => item(`v${i}`))))

    const result = await fetchPlaylistVideos('https://www.youtube.com/watch?v=v0&list=PLbig', 25, KEY)

    expect(result.videos).toHaveLength(25)
  })

  it('TC-MTG-YTPL-API-04: skips "Private video" and "Deleted video" entries', async () => {
    fetchMock.mockResolvedValueOnce(page([
      item('a'),
      item('p', 'Private video'),
      item('d', 'Deleted video'),
      item('b'),
    ]))

    const result = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, KEY)

    expect(result.videos.map((v) => v.videoId)).toEqual(['a', 'b'])
    expect(result.videos[0].url).toBe('https://www.youtube.com/watch?v=a')
  })

  it('TC-MTG-YTPL-API-05: stops when there is no nextPageToken', async () => {
    fetchMock.mockResolvedValueOnce(page([item('a')]))

    const result = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, KEY)

    expect(result.videos).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    [403, 'quotaExceeded', /quota/i],
    [403, 'forbidden', /refused/i],
    [404, 'playlistNotFound', /not found/i],
    [400, 'keyInvalid', /key was rejected/i],
    [500, 'backendError', /HTTP 500/],
  ])('TC-MTG-YTPL-API-06: maps HTTP %s %s to YOUTUBE_PLAYLIST_FETCH_FAILED without leaking the key', async (status, reason, message) => {
    fetchMock.mockResolvedValueOnce(apiError(status, reason))

    const error = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, KEY).catch((e) => e)

    expect(error.code).toBe('YOUTUBE_PLAYLIST_FETCH_FAILED')
    expect(error.message).toMatch(message)
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(KEY)
  })

  it('TC-MTG-YTPL-API-07: a network failure is YOUTUBE_PLAYLIST_FETCH_FAILED', async () => {
    fetchMock.mockRejectedValueOnce(new Error(`connect ECONNREFUSED ?key=${KEY}`))

    const error = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, KEY).catch((e) => e)

    expect(error.code).toBe('YOUTUBE_PLAYLIST_FETCH_FAILED')
    expect(error.message).not.toContain(KEY)
  })

  it('TC-MTG-YTPL-API-08: a playlist with only private entries is YOUTUBE_PLAYLIST_EMPTY', async () => {
    fetchMock.mockResolvedValueOnce(page([item('p', 'Private video')]))

    const error = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, KEY).catch((e) => e)

    expect(error.code).toBe('YOUTUBE_PLAYLIST_EMPTY')
  })
})

describe('fetchPlaylistVideos without a Data API key', () => {
  it('TC-MTG-YTPL-RSS-01: falls back to the RSS feed', async () => {
    const xml = '<feed><entry><yt:videoId>r1</yt:videoId><title>One</title></entry><entry><yt:videoId>r2</yt:videoId><title>Two</title></entry></feed>'
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: () => Promise.resolve(xml) })

    const result = await fetchPlaylistVideos('https://www.youtube.com/playlist?list=PL1', 10, '')

    expect(result.videos.map((v) => v.videoId)).toEqual(['r1', 'r2'])
    expect(String(fetchMock.mock.calls[0][0])).toContain('feeds/videos.xml?playlist_id=PL1')
  })
})
