import { statSync } from 'node:fs'
import path from 'node:path'
import { previews } from './library'
import type { Track } from './playlist'

/** Clips are constant 80 kbit/s (scripts/learn-voice.mjs). Learn pages are built ahead of time, so the file is there. */
export const clipSeconds = (slug: string) =>
  Math.floor(statSync(path.join(process.cwd(), 'public/audio/learn', `${slug}.mp3`)).size / 10_000)

/** LRN-007: every lesson, in the order the Learn page lists them. */
export const learnTracks = (): Track[] =>
  previews.map(({ slug, title, image }) => ({ slug, title, image, seconds: clipSeconds(slug) }))
