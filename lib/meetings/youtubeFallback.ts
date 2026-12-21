import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'

import { MeetingError } from './errors'
import { transcribeAudio } from './transcribe'
import { parseYouTubeUrl } from './youtube'

const execFileAsync = promisify(execFile)

export async function transcribeYouTubeViaWhisperFallback(youtubeUrl: string): Promise<{ videoId: string; transcript: string; method: 'whisper_fallback' }> {
  const { videoId } = parseYouTubeUrl(youtubeUrl)

  const tempDir = '/tmp'
  const outFile = path.join(tempDir, `yt-${videoId}-${randomUUID()}.m4a`)

  try {
    await execFileAsync('yt-dlp', ['-f', 'bestaudio[ext=m4a]/bestaudio', '--no-playlist', '-o', outFile, youtubeUrl], {
      timeout: 120_000,
      maxBuffer: 1024 * 1024,
    })
  } catch (err) {
    throw new MeetingError('YOUTUBE_FALLBACK_DOWNLOAD_FAILED', 'Could not download YouTube audio for fallback transcription', {
      cause: err instanceof Error ? err.message : String(err),
      hint: 'Install yt-dlp on the server or use caption-enabled videos.',
    })
  }

  try {
    const audioBuffer = await fs.readFile(outFile)
    const transcript = await transcribeAudio(audioBuffer, path.basename(outFile))
    return { videoId, transcript, method: 'whisper_fallback' }
  } catch (err) {
    if (err instanceof MeetingError) throw err
    throw new MeetingError('YOUTUBE_FALLBACK_TRANSCRIBE_FAILED', 'Fallback Whisper transcription failed', {
      cause: err instanceof Error ? err.message : String(err),
    })
  } finally {
    await fs.unlink(outFile).catch(() => {})
  }
}
