/**
 * Smoke test for the revived YouTube pipeline (MTG-014, MTG-015).
 *
 * Usage (from the repo root):
 *
 *   npx tsx --env-file=<env file> scripts/verifyYoutubePipeline.ts
 *   npx tsx --env-file=<env file> scripts/verifyYoutubePipeline.ts --playlist <url> --videos <id>,<id>
 *
 * Needs YOUTUBE_DATA_API_KEY and SUPADATA_API_KEY in the env file.
 *
 * 1. Enumerates a public playlist with more than 15 items through the Data API
 *    (the RSS feed it replaces stops at 15) and prints the count.
 * 2. Fetches Supadata transcripts (mode=native) for two short public captioned
 *    videos and prints segment counts, credits billed and at most 80 characters
 *    of text.
 * 3. Prints Supadata credit usage from GET /v1/me.
 *
 * Never prints API keys. Cost: 1 Data API quota unit per playlist page,
 * 1 Supadata credit per video.
 */

import { fetchPlaylistVideos } from '@/lib/meetings/youtubePlaylist'
import { SupadataSource } from '@/lib/meetings/transcript/sources'

// 3Blue1Brown, "Essence of linear algebra" (16+ chapters).
const DEFAULT_PLAYLIST = 'https://www.youtube.com/playlist?list=PLZHQObOWTQDPD3MizzM2xVFitgF8hE_ab'
// "Me at the zoo" (19 s) and "Never Gonna Give You Up" (3.5 min), both captioned.
const DEFAULT_VIDEOS = ['jNQXAC9IVRw', 'dQw4w9WgXcQ']
const PREVIEW_CHARS = 80
const RSS_CAP = 15

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}

/** Anything printed goes through here, so a key can never reach stdout. */
function redact(text: string, secrets: string[]): string {
  return secrets.filter(Boolean).reduce((out, secret) => out.split(secret).join('[redacted]'), text)
}

async function main(): Promise<number> {
  const dataKey = process.env.YOUTUBE_DATA_API_KEY?.trim() ?? ''
  const supadataKey = process.env.SUPADATA_API_KEY?.trim() ?? ''
  const secrets = [dataKey, supadataKey]
  const say = (line: string) => console.log(redact(line, secrets))
  let failures = 0

  say(`YOUTUBE_DATA_API_KEY: ${dataKey ? 'set' : 'MISSING'}`)
  say(`SUPADATA_API_KEY: ${supadataKey ? 'set' : 'MISSING'}`)

  // 1. Playlist enumeration.
  const playlistUrl = arg('playlist') ?? DEFAULT_PLAYLIST
  say(`\n[playlist] ${playlistUrl}`)
  if (!dataKey) {
    say('[playlist] FAIL: YOUTUBE_DATA_API_KEY is not set (the RSS fallback stops at 15 items)')
    failures += 1
  } else {
    try {
      const { videos } = await fetchPlaylistVideos(playlistUrl, 200, dataKey)
      const ok = videos.length > RSS_CAP
      say(`[playlist] ${ok ? 'OK' : 'FAIL'}: ${videos.length} watchable items via the Data API (RSS cap is ${RSS_CAP})`)
      if (!ok) failures += 1
    } catch (error) {
      const err = error as { code?: string; message?: string }
      say(`[playlist] FAIL: ${err.code ?? 'ERROR'} ${err.message ?? String(error)}`)
      failures += 1
    }
  }

  // 2. Supadata transcripts.
  const videoIds = (arg('videos') ?? DEFAULT_VIDEOS.join(',')).split(',').map((id) => id.trim()).filter(Boolean)
  if (!supadataKey) {
    say('\n[supadata] FAIL: SUPADATA_API_KEY is not set')
    failures += 1
  } else {
    const source = new SupadataSource(supadataKey)
    for (const videoId of videoIds) {
      const result = await source.fetchDetailed({ videoId, url: `https://www.youtube.com/watch?v=${videoId}` })
      const credits = result.billableRequests ?? 'n/a'
      if (result.ok) {
        const preview = result.transcript.slice(0, PREVIEW_CHARS).replace(/\s+/g, ' ')
        say(`\n[supadata] OK ${videoId}: ${result.segmentCount} segments, ${result.transcript.length} chars, lang=${result.language}, credits=${credits}`)
        say(`[supadata]    "${preview}${result.transcript.length > PREVIEW_CHARS ? '…' : ''}"`)
      } else {
        say(`\n[supadata] FAIL ${videoId}: ${result.reason}${result.detail ? ` (${result.detail})` : ''}, credits=${credits}`)
        failures += 1
      }
    }

    // 3. Credit usage.
    try {
      const response = await fetch('https://api.supadata.ai/v1/me', {
        headers: { 'x-api-key': supadataKey, accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      })
      if (response.ok) {
        const me = await response.json() as { plan?: string; usedCredits?: number; maxCredits?: number }
        say(`\n[supadata] credits: ${me.usedCredits ?? '?'} used of ${me.maxCredits ?? '?'} this period (plan ${me.plan ?? '?'})`)
      } else {
        say(`\n[supadata] credit usage unavailable (HTTP ${response.status})`)
      }
    } catch (error) {
      say(`\n[supadata] credit usage unavailable (${error instanceof Error ? error.name : 'error'})`)
    }
  }

  say(failures === 0 ? '\nPASS' : `\nFAIL (${failures} check(s) failed)`)
  return failures === 0 ? 0 : 1
}

main().then((code) => process.exit(code), (error) => {
  console.error(`verifyYoutubePipeline crashed: ${error instanceof Error ? error.name : 'error'}`)
  process.exit(2)
})
