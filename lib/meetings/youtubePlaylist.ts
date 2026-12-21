import { MeetingError } from './errors'

type PlaylistVideo = { videoId: string; title: string; url: string }

/** Placeholder titles YouTube returns for entries the caller cannot watch. */
const UNWATCHABLE_TITLES = new Set(['Private video', 'Deleted video'])

const DATA_API_PAGE_SIZE = 50
const REQUEST_TIMEOUT_MS = 10_000
/**
 * Hard ceiling on Data API pages per request. max_items is capped at 10 by the
 * route, so one page normally suffices; the extra pages only cover playlists
 * whose first entries are private or deleted. Each page costs 1 quota unit.
 */
const MAX_PAGES = 5

/**
 * The playlist id from a `playlist?list=` or `watch?v=..&list=` URL.
 * Any YouTube URL carrying a `list` parameter is accepted.
 */
export function extractPlaylistId(url: string): string {
  try {
    const u = new URL(url)
    const id = u.searchParams.get('list')?.trim()
    if (!id) throw new Error('missing list param')
    return id
  } catch {
    throw new MeetingError('YOUTUBE_PLAYLIST_INVALID_URL', 'Invalid YouTube playlist URL')
  }
}

type PlaylistItemsResponse = {
  nextPageToken?: string
  items?: Array<{
    snippet?: { title?: string; resourceId?: { videoId?: string } }
    contentDetails?: { videoId?: string }
  }>
  error?: { code?: number; message?: string; errors?: Array<{ reason?: string }> }
}

/**
 * A Data API error the user can act on. The request URL carries the API key,
 * so nothing from the request is ever echoed into the message.
 */
function dataApiError(status: number, body: PlaylistItemsResponse | null): MeetingError {
  const reason = body?.error?.errors?.[0]?.reason ?? ''
  let message: string
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded' || reason === 'rateLimitExceeded') {
    message = 'The YouTube playlist lookup quota is used up for today. Try again later.'
  } else if (reason === 'keyInvalid' || reason === 'keyExpired') {
    message = 'The YouTube Data API key was rejected. Check YOUTUBE_DATA_API_KEY.'
  } else if (status === 404 || reason === 'playlistNotFound') {
    message = 'That playlist was not found. It may be private or deleted.'
  } else if (status === 403) {
    message = 'YouTube refused the playlist lookup (the playlist may be private, or the API key is restricted).'
  } else {
    message = `Could not read the playlist from YouTube (HTTP ${status}).`
  }
  return new MeetingError('YOUTUBE_PLAYLIST_FETCH_FAILED', message, { status, reason: reason || null })
}

/**
 * Enumerates a playlist through the YouTube Data API v3 (`playlistItems.list`),
 * paginating until `maxItems` watchable videos are found. Private and deleted
 * entries are skipped rather than queued, since no source can read them.
 */
async function fetchViaDataApi(playlistId: string, maxItems: number, apiKey: string): Promise<PlaylistVideo[]> {
  const videos: PlaylistVideo[] = []
  const seen = new Set<string>()
  let pageToken: string | undefined

  for (let page = 0; page < MAX_PAGES && videos.length < maxItems; page += 1) {
    const params = new URLSearchParams({
      part: 'snippet,contentDetails',
      maxResults: String(DATA_API_PAGE_SIZE),
      playlistId,
      key: apiKey,
    })
    if (pageToken) params.set('pageToken', pageToken)

    let response: Response
    try {
      response = await globalThis.fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw new MeetingError('YOUTUBE_PLAYLIST_FETCH_FAILED', 'Could not reach YouTube to read the playlist.')
    }

    const body = await response.json().catch(() => null) as PlaylistItemsResponse | null
    if (!response.ok) throw dataApiError(response.status, body)

    for (const item of body?.items ?? []) {
      const title = (item.snippet?.title ?? '').trim()
      if (UNWATCHABLE_TITLES.has(title)) continue
      const videoId = (item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId ?? '').trim()
      if (!videoId || seen.has(videoId)) continue
      seen.add(videoId)
      videos.push({ videoId, title, url: `https://www.youtube.com/watch?v=${videoId}` })
      if (videos.length >= maxItems) break
    }

    pageToken = body?.nextPageToken
    if (!pageToken) break
  }

  return videos
}

/**
 * The public RSS feed. Capped by YouTube at the 15 most recent entries, so it
 * is only used when no Data API key is configured.
 */
async function fetchViaRss(playlistId: string, maxItems: number): Promise<PlaylistVideo[]> {
  const feedUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`

  const res = await fetch(feedUrl)
  if (!res.ok) throw new MeetingError('YOUTUBE_PLAYLIST_FETCH_FAILED', `Could not fetch playlist feed (${res.status})`)
  const xml = await res.text()

  const entries = [...xml.matchAll(/<entry>[\s\S]*?<\/entry>/g)].map((m) => m[0])
  const videos: PlaylistVideo[] = []

  for (const e of entries.slice(0, maxItems)) {
    const videoId = (e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] || '').trim()
    const title = (e.match(/<title>([^<]+)<\/title>/)?.[1] || '').trim()
    if (!videoId) continue
    videos.push({
      videoId,
      title,
      url: `https://www.youtube.com/watch?v=${videoId}`,
    })
  }
  return videos
}

export async function fetchPlaylistVideos(
  playlistUrl: string,
  maxItems = 10,
  apiKey: string = process.env.YOUTUBE_DATA_API_KEY?.trim() ?? '',
): Promise<{ playlistId: string; videos: PlaylistVideo[] }> {
  const playlistId = extractPlaylistId(playlistUrl)
  const limit = Math.max(1, Math.floor(maxItems))

  const videos = apiKey
    ? await fetchViaDataApi(playlistId, limit, apiKey)
    : await fetchViaRss(playlistId, limit)

  if (videos.length === 0) {
    throw new MeetingError('YOUTUBE_PLAYLIST_EMPTY', 'No videos found in playlist')
  }

  return { playlistId, videos }
}
