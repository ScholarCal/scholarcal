import { MeetingError } from './errors'
import { TranscriptResolver } from './transcript/TranscriptResolver'
import { defaultTranscriptSources } from './transcript/sources'

function extractVideoId(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.split('/').filter(Boolean)[0]
      return id || null
    }
    if (u.hostname.includes('youtube.com')) {
      const id = u.searchParams.get('v')
      return id || null
    }
  } catch {
    return null
  }
  return null
}

export function parseYouTubeUrl(url: string): { videoId: string } {
  const videoId = extractVideoId(url)
  if (!videoId) throw new MeetingError('YOUTUBE_INVALID_URL', 'Invalid YouTube URL')
  return { videoId }
}

/**
 * Reads a video's captions.
 *
 * The sourcing itself lives behind `TranscriptResolver`, so how a transcript is
 * obtained can change without this signature or any caller changing with it.
 * The thrown error now carries a diagnosed code — a bot check no longer
 * masquerades as "this video has no captions".
 */
export async function fetchYouTubeTranscript(
  url: string,
  resolver: TranscriptResolver = new TranscriptResolver(defaultTranscriptSources()),
): Promise<{ videoId: string; transcript: string; language: string }> {
  const { videoId } = parseYouTubeUrl(url)
  const resolved = await resolver.resolve({ videoId, url })
  return { videoId, transcript: resolved.transcript, language: resolved.language }
}
