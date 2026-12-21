import { planIncludesCapability, type PlanCapability } from './capabilities'
import { PLAN_CATALOG, type PlanTier } from './planCatalog'

/**
 * Pricing-card and comparison copy generated from PLAN_CATALOG (PRC-003), so
 * the numbers on /pricing, the upgrade prompts and the API usage report can
 * never drift from each other. Capability lines (searchable history, booking
 * branding, desktop companion) mirror lib/billing/capabilities.ts; a test pins
 * them together.
 */

export type PlanFeatureLine = {
  text: string
  /** Rendered with emphasis: what this plan adds over the one below. */
  highlight?: boolean
}

/**
 * What the pricing copy may advertise. `videoSummaries` comes from
 * isVideoSummariesEnabledOnServer() (MTG-018): while video summaries are
 * switched off, the YouTube and playlist lines are left out of the cards and
 * the comparison table. Required so no caller can forget the flag.
 */
export type PlanFeatureOptions = {
  videoSummaries: boolean
}

export type PlanCardContent = {
  tier: PlanTier
  name: string
  tagline: string
  monthlyPrice: number
  annualPrice: number
  /** Annual price spread over 12 months, e.g. 3.25. 0 for Free. */
  annualMonthlyEquivalent: number
  /** Whole-percent saving of annual over 12 monthly payments (rounded down). */
  annualSavingsPercent: number
  /** "Everything in Free, plus:" — null for Free. */
  inheritsLabel: string | null
  features: PlanFeatureLine[]
}

const n = (value: number) => value.toLocaleString('en-US')
const plural = (value: number, one: string, many: string) => `${n(value)} ${value === 1 ? one : many}`

export const CALENDAR_SYNC_LINE = 'Calendar sync with Google, Outlook and Canvas'
export const SEARCHABLE_HISTORY_LINE = 'Searchable meeting, notes and calendar history (semantic search)'
export const BOOKING_LINK_LINE = 'Shareable booking link'
export const BOOKING_BRANDING_LINE = 'Custom booking page (logo & background)'
export const UNLIMITED_NOTES_LINE = 'Unlimited notes'
export const DESKTOP_COMPANION_LINE = 'Desktop calendar companion (Mac & Windows): reminders, one-click recording, live captions'
export const COMPANION_ASK_LINE = 'Ask your companion about past meetings'

/** True when `tier` unlocks every capability and the plan it builds on does not. */
function addsCapabilities(tier: PlanTier, below: PlanTier | null, capabilities: PlanCapability[]): boolean {
  const has = (plan: PlanTier) => capabilities.every((capability) => planIncludesCapability(plan, capability))
  return has(tier) && !(below !== null && has(below))
}

/**
 * Companion lines a card adds over the plan below it: the companion itself
 * (desktopCompanion) and asking it about past meetings, which also needs
 * knowledgeSearch (POST /api/companion/ask is Pro-only).
 */
function companionLines(tier: PlanTier, below: PlanTier | null): PlanFeatureLine[] {
  return [
    ...(addsCapabilities(tier, below, ['desktopCompanion']) ? [{ text: DESKTOP_COMPANION_LINE, highlight: true }] : []),
    ...(addsCapabilities(tier, below, ['desktopCompanion', 'knowledgeSearch']) ? [{ text: COMPANION_ASK_LINE, highlight: true }] : []),
  ]
}

/** null in the catalog means unlimited, and feature_policy enforces it as NULL. */
function notesLine(notes: number | null): string {
  return notes === null ? UNLIMITED_NOTES_LINE : `${plural(notes, 'new note', 'new notes')} / week`
}

/**
 * Paid cards inherit everything below them, so they repeat the notes line only
 * when their allowance differs from the plan they build on.
 */
function notesLinesOver(tier: PlanTier, below: PlanTier): PlanFeatureLine[] {
  const notes = PLAN_CATALOG[tier].weekly.notes
  return notes === PLAN_CATALOG[below].weekly.notes ? [] : [{ text: notesLine(notes) }]
}

function weeklyLines(tier: PlanTier): Record<string, string> {
  const w = PLAN_CATALOG[tier].weekly
  return {
    ai: `${n(w.aiSchedulingCalls)} AI scheduling requests / week`,
    meetings: `${plural(w.meetings, 'recorded meeting', 'recorded meetings')} / week`,
    minutes: `${n(w.transcriptionMinutes)} transcription minutes / week`,
    youtube: `${plural(w.youtubeSummaries, 'YouTube video summary', 'YouTube video summaries')} / week`,
    playlists: `${plural(w.playlists, 'playlist ingestion', 'playlist ingestions')} / week`,
  }
}

function pricing(tier: PlanTier) {
  const { monthlyPrice, annualPrice } = PLAN_CATALOG[tier]
  const twelveMonths = monthlyPrice * 12
  return {
    monthlyPrice,
    annualPrice,
    annualMonthlyEquivalent: annualPrice > 0 ? Math.floor((annualPrice / 12) * 100) / 100 : 0,
    annualSavingsPercent: twelveMonths > 0 ? Math.floor(((twelveMonths - annualPrice) / twelveMonths) * 100) : 0,
  }
}

export function planCardContent(tier: PlanTier, options: PlanFeatureOptions): PlanCardContent {
  const lines = weeklyLines(tier)
  const videoLines = (highlight: boolean): PlanFeatureLine[] =>
    options.videoSummaries
      ? [
          { text: lines.youtube, ...(highlight ? { highlight: true } : {}) },
          { text: lines.playlists, ...(highlight ? { highlight: true } : {}) },
        ]
      : []
  if (tier === 'free') {
    return {
      tier,
      name: PLAN_CATALOG.free.name,
      tagline: 'The basics, free for good. Sync your calendars and let AI plan your week.',
      ...pricing(tier),
      inheritsLabel: null,
      features: [
        { text: CALENDAR_SYNC_LINE },
        { text: BOOKING_LINK_LINE },
        { text: notesLine(PLAN_CATALOG.free.weekly.notes) },
        { text: lines.ai },
        { text: lines.meetings },
        { text: lines.minutes },
        ...companionLines('free', null),
      ],
    }
  }
  if (tier === 'pro') {
    return {
      tier,
      name: PLAN_CATALOG.pro.name,
      tagline: 'More AI scheduling and meetings, YouTube lectures turned into notes, and a booking page with your brand.',
      ...pricing(tier),
      inheritsLabel: `Everything in ${PLAN_CATALOG.free.name}, plus:`,
      features: [
        { text: lines.ai },
        { text: lines.meetings },
        { text: lines.minutes },
        ...videoLines(true),
        { text: BOOKING_BRANDING_LINE, highlight: true },
        ...companionLines('pro', 'free'),
        ...notesLinesOver('pro', 'free'),
      ],
    }
  }
  return {
    tier,
    name: PLAN_CATALOG.max.name,
    tagline: 'The most transcription, plus a searchable history of everything you have said, written and scheduled.',
    ...pricing(tier),
    inheritsLabel: `Everything in ${PLAN_CATALOG.pro.name}, plus:`,
    features: [
      { text: `${lines.minutes} — the most`, highlight: true },
      { text: lines.meetings },
      { text: lines.ai },
      ...videoLines(false),
      { text: SEARCHABLE_HISTORY_LINE, highlight: true },
      ...companionLines('max', 'pro'),
      ...notesLinesOver('max', 'pro'),
    ],
  }
}

export type PlanComparisonRow = {
  label: string
  values: Record<PlanTier, string>
}

const INCLUDED = 'Included'
const NOT_INCLUDED = '—'

function weeklyRow(label: string, key: 'aiSchedulingCalls' | 'meetings' | 'transcriptionMinutes' | 'youtubeSummaries' | 'playlists'): PlanComparisonRow {
  const value = (tier: PlanTier) => {
    const amount = PLAN_CATALOG[tier].weekly[key]
    return amount > 0 ? n(amount) : NOT_INCLUDED
  }
  return { label, values: { free: value('free'), pro: value('pro'), max: value('max') } }
}

function capabilityRow(label: string, capability: PlanCapability): PlanComparisonRow {
  const value = (tier: PlanTier) => (planIncludesCapability(tier, capability) ? INCLUDED : NOT_INCLUDED)
  return { label, values: { free: value('free'), pro: value('pro'), max: value('max') } }
}

function notesRow(): PlanComparisonRow {
  const value = (tier: PlanTier) => {
    const notes = PLAN_CATALOG[tier].weekly.notes
    return notes === null ? 'Unlimited' : n(notes)
  }
  return { label: 'Notes / week', values: { free: value('free'), pro: value('pro'), max: value('max') } }
}

export function planComparisonRows(options: PlanFeatureOptions): PlanComparisonRow[] {
  const price = (tier: PlanTier, cadence: 'monthly' | 'annual') => {
    const amount = cadence === 'annual' ? PLAN_CATALOG[tier].annualPrice : PLAN_CATALOG[tier].monthlyPrice
    return amount === 0 ? '$0' : `$${amount % 1 === 0 ? amount : amount.toFixed(2)}`
  }
  return [
    { label: 'Monthly price', values: { free: price('free', 'monthly'), pro: price('pro', 'monthly'), max: price('max', 'monthly') } },
    { label: 'Annual price', values: { free: price('free', 'annual'), pro: price('pro', 'annual'), max: price('max', 'annual') } },
    { label: 'Calendar sync', values: { free: INCLUDED, pro: INCLUDED, max: INCLUDED } },
    { label: 'Shareable booking link', values: { free: INCLUDED, pro: INCLUDED, max: INCLUDED } },
    notesRow(),
    weeklyRow('AI scheduling requests / week', 'aiSchedulingCalls'),
    weeklyRow('Recorded meetings / week', 'meetings'),
    weeklyRow('Transcription minutes / week', 'transcriptionMinutes'),
    ...(options.videoSummaries
      ? [weeklyRow('YouTube summaries / week', 'youtubeSummaries'), weeklyRow('Playlist ingestions / week', 'playlists')]
      : []),
    { label: 'Searchable history (semantic search)', values: { free: NOT_INCLUDED, pro: NOT_INCLUDED, max: INCLUDED } },
    { label: 'Booking page branding (logo & background)', values: { free: NOT_INCLUDED, pro: INCLUDED, max: INCLUDED } },
    capabilityRow('Desktop calendar companion (Mac & Windows)', 'desktopCompanion'),
  ]
}

/** Short "what you get" list for upgrade prompts (Plus vs Pro). */
export function upgradeHighlights(tier: Exclude<PlanTier, 'free'>): string[] {
  const lines = weeklyLines(tier)
  return tier === 'pro'
    ? [lines.meetings, lines.minutes, lines.ai, lines.youtube, BOOKING_BRANDING_LINE]
    : [lines.meetings, lines.minutes, lines.ai, SEARCHABLE_HISTORY_LINE]
}
