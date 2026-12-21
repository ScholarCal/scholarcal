#!/usr/bin/env node
/**
 * Renders one backdrop image per beat: gradient, wordmark, and the caption.
 *
 * Chrome draws these because the ffmpeg on this machine has no drawtext filter,
 * and a browser gives the real typeface anyway. assemble-demo.sh overlays the
 * panel recording on top of each image.
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = resolve(import.meta.dirname, '../..')
const TEMPLATE = pathToFileURL(join(REPO, 'scripts/demo/frame.html')).href
const OUT = process.env.DEMO_OUT ?? join(REPO, 'demo-out')
const WORK = join(OUT, 'work')

/** Keep in step with docs/demo/extension-video.md. */
export const CAPTIONS = {
  '01-consent': "ScholarCal opens beside whatever you're doing.",
  '02-calendar': 'Your week, without leaving the page.',
  '03-add': 'Add an event in a few seconds.',
  '04-assistant': 'Ask for time. ScholarCal finds it.',
  '05-notes': 'Every note, in the panel.',
  '06-recorder': 'Record a lecture. Get the notes written up.',
  '07-background': 'Make it yours.',
  '08-canvas': 'On Canvas, your week sits right there.',
}

const FOOTNOTES = {
  '06-recorder': 'Recording starts only after you confirm consent.',
  '08-canvas': 'Canvas data is read, never modified.',
}

function browser(args) {
  const result = spawnSync('agent-browser', args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`agent-browser ${args.join(' ')}\n${result.stderr || result.stdout}`)
  return result.stdout
}

function main() {
  mkdirSync(WORK, { recursive: true })
  browser(['set', 'viewport', '1920', '1080'])

  for (const [id, caption] of Object.entries(CAPTIONS)) {
    const url = new URL(TEMPLATE)
    url.searchParams.set('caption', caption)
    if (FOOTNOTES[id]) url.searchParams.set('footnote', FOOTNOTES[id])
    browser(['open', url.href])
    const out = join(WORK, `bg-${id}.png`)
    browser(['screenshot', out])
    console.log(`  ${id} → ${out}`)
  }
}

main()
