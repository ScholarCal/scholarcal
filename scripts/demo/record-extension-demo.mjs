#!/usr/bin/env node
/**
 * Records the Chrome extension demo, one clip per beat.
 *
 * The beats, captions and rules live in docs/demo/extension-video.md; this file
 * performs them. Each beat is its own clip so a bad take is re-shot on its own
 * (`--only 04-assistant`) instead of recording the whole video again.
 *
 * Sign-in is deliberately not automated. Google blocks OAuth in automated
 * browsers ("this browser or app may not be secure"), and an agent should not be
 * typing anybody's password regardless. `--sign-in` opens the page and waits for
 * a human; the profile keeps the session for later runs.
 */

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const REPO = resolve(import.meta.dirname, '../..')
const EXTENSION = join(REPO, 'extension')
const OUT = process.env.DEMO_OUT ?? join(REPO, 'demo-out')
const PROFILE = process.env.DEMO_PROFILE ?? join(homedir(), '.scholarcal-demo-profile')
const PANEL_WIDTH = 420
const PANEL_HEIGHT = 900

/** The side panel's id is derived from the unpacked path, so it is stable per checkout. */
const PANEL_ID = process.env.DEMO_EXTENSION_ID ?? 'ehmpcmnapngoebffkcojhjiagajlafcp'
const PANEL_URL = `chrome-extension://${PANEL_ID}/sidepanel/index.html`

function browser(args, { allowFailure = false } = {}) {
  const result = spawnSync('agent-browser', ['--extension', EXTENSION, '--profile', PROFILE, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.status !== 0 && !allowFailure) {
    throw new Error(`agent-browser ${args.join(' ')}\n${output}`)
  }
  return output
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * One beat. `steps` run while the camera rolls; `setup` runs before it starts,
 * so navigation and loading never appear in the clip.
 */
const BEATS = [
  {
    id: '01-consent',
    caption: "ScholarCal opens beside whatever you're doing.",
    setup: [['open', PANEL_URL]],
    steps: [
      ['wait', 1200],
      ['click', '#consent-agree-btn'],
      ['wait', 2000],
    ],
  },
  {
    id: '02-calendar',
    caption: 'Your week, without leaving the page.',
    setup: [['open', PANEL_URL], ['wait', 2500]],
    steps: [
      ['wait', 1200],
      ['scroll', '#upcoming-section'],
      ['wait', 1800],
    ],
  },
  {
    id: '03-add',
    caption: 'Add an event in a few seconds.',
    setup: [['open', PANEL_URL], ['wait', 2500]],
    steps: [
      ['click', '[data-tab="add"]'],
      ['wait', 800],
      ['type', '#add-title', 'Study group — Chapter 4'],
      ['wait', 600],
      ['click', '#add-submit'],
      ['wait', 2500],
    ],
  },
  {
    id: '04-assistant',
    caption: 'Ask for time. ScholarCal finds it.',
    setup: [['open', PANEL_URL], ['wait', 2500]],
    steps: [
      ['click', '[data-tab="chat"]'],
      ['wait', 800],
      ['type', '#chat-input', "Find me two hours to study before Friday's quiz"],
      ['wait', 600],
      ['click', '#chat-send'],
      ['wait', 7000],
    ],
  },
  {
    id: '05-notes',
    caption: 'Every note, in the panel.',
    setup: [['open', PANEL_URL], ['wait', 2500]],
    steps: [
      ['click', '[data-tab="notes"]'],
      ['wait', 2500],
      ['scroll', '#notes-root'],
      ['wait', 1500],
    ],
  },
  {
    id: '06-recorder',
    caption: 'Record a lecture. Get the notes written up.',
    setup: [['open', PANEL_URL], ['wait', 2500]],
    steps: [
      ['click', '[data-tab="record"]'],
      ['wait', 800],
      ['type', '#record-title', 'Biology 101 · Lecture 4'],
      ['wait', 500],
      // The permission tick is part of the story, not an obstacle to edit around.
      ['click', '#record-consent'],
      ['wait', 1500],
    ],
  },
  {
    id: '07-background',
    caption: 'Make it yours.',
    setup: [['open', PANEL_URL], ['wait', 2500]],
    steps: [
      ['click', '.sp-appearance summary'],
      ['wait', 1200],
      ['click', '#appearance-options button:nth-of-type(3)'],
      ['wait', 2500],
    ],
  },
]

function actOnce([verb, target, value]) {
  switch (verb) {
    case 'open':
      return browser(['open', target])
    case 'click':
      return browser(['click', target])
    case 'type':
      return browser(['fill', target, value ?? ''])
    case 'scroll':
      return browser(['eval', `document.querySelector(${JSON.stringify(target)})?.scrollIntoView({behavior:'smooth'})`], { allowFailure: true })
    default:
      throw new Error(`Unknown step: ${verb}`)
  }
}

async function run(steps) {
  for (const step of steps) {
    if (step[0] === 'wait') {
      await wait(step[1])
      continue
    }
    try {
      actOnce(step)
    } catch (error) {
      // A missing element is worth seeing, but it should not abandon the shoot:
      // the clip is reviewed by eye anyway.
      console.warn(`  ! ${step[0]} ${step[1]}: ${String(error).split('\n')[1] ?? error}`)
    }
    await wait(450)
  }
}

async function signIn() {
  console.log('Opening the sign-in page in the demo profile.')
  console.log('Use the DEMO account, not your own. GitHub works in this browser; Google blocks it.')
  browser(['open', 'https://scholarcal.com/auth/signin'])
  console.log('\nSign in in the window that opened, then re-run without --sign-in.')
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--sign-in')) return signIn()

  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null
  const beats = only ? BEATS.filter((beat) => beat.id === only) : BEATS
  if (beats.length === 0) throw new Error(`No beat named ${only}. Known: ${BEATS.map((b) => b.id).join(', ')}`)

  mkdirSync(OUT, { recursive: true })
  if (!existsSync(PROFILE) || readdirSync(PROFILE).length === 0) {
    console.warn(`No signed-in profile at ${PROFILE}. Run with --sign-in first, or the panel will only show its sign-in gate.`)
  }

  browser(['set', 'viewport', String(PANEL_WIDTH), String(PANEL_HEIGHT)])

  for (const beat of beats) {
    console.log(`▶ ${beat.id} — ${beat.caption}`)
    await run(beat.setup ?? [])
    const clip = join(OUT, `${beat.id}.webm`)
    browser(['record', 'start', clip, '--cursor', '--fps', '30'])
    await run(beat.steps)
    browser(['record', 'stop'])
    console.log(`  saved ${clip}`)
  }

  console.log('\nClips in', OUT)
  console.log('Next: scripts/demo/assemble-demo.sh')
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
