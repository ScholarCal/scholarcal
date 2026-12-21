/**
 * ScholarCal World — scene configuration.
 *
 * This is the single place the fly-through is defined. Scene stills are already
 * generated and live; the camera clips are rendered separately (see
 * scholarcal-marketing/render/). Until a clip exists, the engine keeps that
 * scene's still up and applies a scroll-driven push-in, so the page is complete
 * and shippable with `clip: null` — adding video later is a config change here,
 * never a rewrite.
 */

export type WorldSection = {
  id: string
  label: string
  still: string
  stillMobile: string
  clip: string | null
  clipMobile: string | null
  accent: string
  scroll?: number
  linger?: number
  eyebrow: string
  title: string
  body: string
  /** Earlier copy for this scene (before #130), rendered under the body. */
  more?: { title: string; body: string }
  tags?: string[]
  cta?: {
    primary: { label: string; href: string }
    secondary?: { label: string; href: string }
  }
}

const S = '/images/world/scenes'
const V = '/videos/world'

/** Flip to false to fall back to stills-only (scroll-driven push-in on each scene). */
export const CLIPS_READY = true

const clip = (name: string) => (CLIPS_READY ? `${V}/${name}.mp4` : null)
const clipM = (name: string) => (CLIPS_READY ? `${V}/${name}-m.mp4` : null)

export const WORLD_SECTIONS: WorldSection[] = [
  {
    id: 'scattered',
    label: 'The problem',
    still: `${S}/scene1.jpg`,
    stillMobile: `${S}/scene1-m.jpg`,
    clip: clip('dive1'),
    clipMobile: clipM('dive1'),
    accent: '#F59E0B',
    eyebrow: 'The problem',
    title: 'Your time lives in ten places at once.',
    body: 'Canvas deadlines, work invites, a group chat, three calendars that disagree. The scheduling tax gets paid in attention — yours.',
    tags: ['Context switching', 'Double bookings', 'Missed deadlines'],
  },
  {
    id: 'mesh',
    label: 'Agent pairing',
    still: `${S}/scene2.jpg`,
    stillMobile: `${S}/scene2-m.jpg`,
    clip: clip('dive2'),
    clipMobile: clipM('dive2'),
    accent: '#7C5CFF',
    // Signature scene — give it a longer dwell than the rest, but relative to
    // the tightened baseline rather than the old 1.7.
    scroll: 1.15,
    linger: 0.4,
    eyebrow: 'How it actually works',
    title: 'Your agent negotiates. Your calendar stays private.',
    body: 'Pair with someone once, and the two agents settle the time between themselves — proposing, countering, confirming — without either side ever reading the other’s calendar.',
    tags: ['Agent pairing', 'Zero calendar disclosure', 'A2A protocol'],
  },
  {
    id: 'assemble',
    label: 'Scheduling',
    still: `${S}/scene3.jpg`,
    stillMobile: `${S}/scene3-m.jpg`,
    clip: clip('dive3'),
    clipMobile: clipM('dive3'),
    accent: '#4F46E5',
    linger: 0.35,
    eyebrow: 'The payoff',
    title: 'The schedule assembles itself.',
    body: 'Ask in plain language. ScholarCal finds the open time, proposes a concrete plan, and waits for your confirmation before it writes a single event.',
    tags: ['Natural language', 'Proposes, never assumes', 'One-tap confirm'],
  },
  {
    id: 'memory',
    label: 'Meetings',
    still: `${S}/scene4.jpg`,
    stillMobile: `${S}/scene4-m.jpg`,
    clip: clip('dive4'),
    clipMobile: clipM('dive4'),
    accent: '#38BDF8',
    eyebrow: 'While you’re in the room',
    title: 'Meetings remember themselves.',
    body: 'Record a lecture or a call and get back a clean summary, the key concepts, and the action items — not a wall of raw transcript.',
    tags: ['Recording', 'Summaries', 'Action items'],
  },
  {
    id: 'hero',
    label: 'ScholarCal',
    still: `${S}/scene5.jpg`,
    stillMobile: `${S}/scene5-m.jpg`,
    clip: clip('dive5'),
    clipMobile: clipM('dive5'),
    accent: '#34D399',
    scroll: 1.05,
    eyebrow: 'ScholarCal',
    title: 'Give your agent a calendar.',
    body: 'Plan your week in ScholarCal or connect your own AI agent. Paired agents can find a time together while your calendar stays private.',
    more: {
      title: 'Give your calendar an agent.',
      body: 'Free for individuals. For teams and companies, we fork and tune ScholarCal into a private scheduling agent built around how you actually work.',
    },
    cta: {
      primary: { label: 'Start free', href: '/auth/signin' },
      secondary: { label: 'Book an enterprise call', href: '/enterprise' },
    },
  },
]

/**
 * Aerial connectors between consecutive scenes (scroll-world architecture B).
 *
 * Each connector pulls up out of scene i, flies across the void, and descends
 * toward scene i+1. Its endpoints are the *actual rendered frames* of the
 * neighbouring dives — not the stills — which is what makes each seam
 * frame-identical rather than a visible pop.
 *
 * The reversal at each seam (forward dive → backward pull-out) is deliberate
 * here: in a god's-eye miniature world it reads as "zoom out to the map, fly to
 * the next island". It would read as a rewind stutter in a first-person
 * walkthrough, which is why architecture A exists for that case.
 *
 * Length must be sections.length - 1. The engine skips falsy entries and simply
 * crossfades that seam, so a missing connector degrades rather than breaks.
 */
export const WORLD_CONNECTORS: (string | null)[] = CLIPS_READY
  ? [`${V}/conn1.mp4`, `${V}/conn2.mp4`, `${V}/conn3.mp4`, `${V}/conn4.mp4`]
  : [null, null, null, null]

export const WORLD_CONNECTORS_MOBILE: (string | null)[] = CLIPS_READY
  ? [`${V}/conn1-m.mp4`, `${V}/conn2-m.mp4`, `${V}/conn3-m.mp4`, `${V}/conn4-m.mp4`]
  : [null, null, null, null]
