/**
 * Recognises a pasted YouTube video or playlist link (MTG-020).
 *
 * The Meetings start area has one link field. When it holds a YouTube link the
 * primary button summarizes the video or playlist instead of recording, so the
 * check has to be strict: a Zoom or Meet link must never be mistaken for a
 * video, and a look-alike host (`youtube.com.example.com`) must be rejected.
 *
 * The returned `url` is canonical, because the server routes accept less than
 * this does: the single-video route only reads `?v=` (so a Shorts or youtu.be
 * link is rewritten to `watch?v=`), and both routes require a full https URL.
 */

export type YouTubeLink =
  | { kind: 'video'; videoId: string; url: string }
  | { kind: 'playlist'; playlistId: string; url: string }

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be'])
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const PLAYLIST_ID = /^[A-Za-z0-9_-]{2,64}$/
/** Path prefixes whose next segment is the video id. */
const VIDEO_PATH_PREFIXES = new Set(['shorts', 'live', 'embed'])

function parseLoose(input: string): URL | null {
  const trimmed = input.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.username || url.password || url.port) return null
    return url
  } catch {
    return null
  }
}

function playlistLink(id: string | null): YouTubeLink | null {
  const playlistId = id?.trim() ?? ''
  if (!PLAYLIST_ID.test(playlistId)) return null
  return { kind: 'playlist', playlistId, url: `https://www.youtube.com/playlist?list=${playlistId}` }
}

function videoLink(id: string | null | undefined): YouTubeLink | null {
  const videoId = id?.trim() ?? ''
  if (!VIDEO_ID.test(videoId)) return null
  return { kind: 'video', videoId, url: `https://www.youtube.com/watch?v=${videoId}` }
}

/**
 * The YouTube video or playlist a pasted string points at, or null.
 *
 * A link carrying `list=` (a playlist page, or a video opened from a playlist)
 * is a playlist; the playlist route accepts both shapes.
 */
export function detectYouTubeLink(input: string | null | undefined): YouTubeLink | null {
  if (typeof input !== 'string') return null
  const url = parseLoose(input)
  if (!url) return null
  const host = url.hostname.toLowerCase()
  const segments = url.pathname.split('/').filter(Boolean)

  if (SHORT_HOSTS.has(host)) {
    if (url.searchParams.has('list')) return playlistLink(url.searchParams.get('list'))
    return segments.length === 1 ? videoLink(segments[0]) : null
  }

  if (!YOUTUBE_HOSTS.has(host)) return null

  if (url.searchParams.has('list')) {
    const path = segments[0]?.toLowerCase()
    if (path === 'playlist' || path === 'watch') return playlistLink(url.searchParams.get('list'))
  }

  if (segments.length === 1 && segments[0].toLowerCase() === 'watch') return videoLink(url.searchParams.get('v'))
  if (segments.length === 2 && VIDEO_PATH_PREFIXES.has(segments[0].toLowerCase())) return videoLink(segments[1])
  return null
}

/** The label of the Meetings primary button for a detected link. */
export function summarizeButtonLabel(link: YouTubeLink): string {
  return link.kind === 'playlist' ? 'Summarize playlist' : 'Summarize video'
}
