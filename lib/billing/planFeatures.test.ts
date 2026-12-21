import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { planIncludesCapability } from './capabilities'
import { PLAN_CATALOG, PLAN_TIERS } from './planCatalog'
import {
  BOOKING_BRANDING_LINE,
  BOOKING_LINK_LINE,
  COMPANION_ASK_LINE,
  DESKTOP_COMPANION_LINE,
  planCardContent,
  planComparisonRows,
  SEARCHABLE_HISTORY_LINE,
  UNLIMITED_NOTES_LINE,
  upgradeHighlights,
} from './planFeatures'

const ON = { videoSummaries: true }
const OFF = { videoSummaries: false }

describe('pricing card content from PLAN_CATALOG (PRC-003)', () => {
  it('TC-PRC-CARD-01: renders the owner-approved card copy (snapshot)', () => {
    const cards = PLAN_TIERS.map((tier) => {
      const card = planCardContent(tier, ON)
      return {
        name: card.name,
        prices: [card.monthlyPrice, card.annualPrice, card.annualMonthlyEquivalent, card.annualSavingsPercent],
        inherits: card.inheritsLabel,
        features: card.features.map((line) => `${line.highlight ? '★ ' : ''}${line.text}`),
      }
    })
    expect(cards).toEqual([
      {
        name: 'Free',
        prices: [0, 0, 0, 0],
        inherits: null,
        features: [
          'Calendar sync with Google, Outlook and Canvas',
          'Shareable booking link',
          'Unlimited notes',
          '10 AI scheduling requests / week',
          '3 recorded meetings / week',
          '60 transcription minutes / week',
        ],
      },
      {
        name: 'Plus',
        prices: [3.99, 39, 3.25, 18],
        inherits: 'Everything in Free, plus:',
        features: [
          '60 AI scheduling requests / week',
          '8 recorded meetings / week',
          '75 transcription minutes / week',
          '★ 4 YouTube video summaries / week',
          '★ 1 playlist ingestion / week',
          '★ Custom booking page (logo & background)',
          '★ Desktop calendar companion (Mac & Windows): reminders, one-click recording, live captions',
        ],
      },
      {
        name: 'Pro',
        prices: [7.99, 79, 6.58, 17],
        inherits: 'Everything in Plus, plus:',
        features: [
          '★ 170 transcription minutes / week — the most',
          '20 recorded meetings / week',
          '250 AI scheduling requests / week',
          '10 YouTube video summaries / week',
          '2 playlist ingestions / week',
          '★ Searchable meeting, notes and calendar history (semantic search)',
          '★ Ask your companion about past meetings',
        ],
      },
    ])
  })

  it('TC-PRC-CARD-02: every number on the cards and comparison table comes from the catalog', () => {
    for (const tier of PLAN_TIERS) {
      const text = planCardContent(tier, ON).features.map((line) => line.text).join('\n')
      const weekly = PLAN_CATALOG[tier].weekly
      expect(text).toContain(`${weekly.meetings.toLocaleString('en-US')} recorded meeting`)
      expect(text).toContain(`${weekly.transcriptionMinutes.toLocaleString('en-US')} transcription minutes`)
      expect(text).toContain(`${weekly.aiSchedulingCalls.toLocaleString('en-US')} AI scheduling requests`)
    }
    const rows = Object.fromEntries(planComparisonRows(ON).map((row) => [row.label, row.values]))
    expect(rows['Recorded meetings / week']).toEqual({ free: '3', pro: '8', max: '20' })
    expect(rows['Transcription minutes / week']).toEqual({ free: '60', pro: '75', max: '170' })
    expect(rows['YouTube summaries / week']).toEqual({ free: '—', pro: '4', max: '10' })
    expect(rows['Annual price']).toEqual({ free: '$0', pro: '$39', max: '$79' })
  })

  it('TC-PRC-CARD-03: capability lines appear on the lowest plan that unlocks them (higher cards inherit)', () => {
    const shown = (tier: 'free' | 'pro' | 'max') => planCardContent(tier, ON).features.map((line) => line.text)
    expect(shown('free')).toContain(BOOKING_LINK_LINE)
    expect(shown('pro')).toContain(BOOKING_BRANDING_LINE)
    expect(shown('max')).toContain(SEARCHABLE_HISTORY_LINE)
    expect(planIncludesCapability('free', 'bookingBranding')).toBe(false)
    expect(planIncludesCapability('pro', 'bookingBranding')).toBe(true)
    expect(planIncludesCapability('pro', 'knowledgeSearch')).toBe(false)
    expect(planIncludesCapability('max', 'knowledgeSearch')).toBe(true)
    for (const tier of PLAN_TIERS) {
      // Every card is "Everything in <lower>, plus", so a line appears once.
      expect(PLAN_TIERS.filter((t) => shown(t).includes(SEARCHABLE_HISTORY_LINE))).toEqual(['max'])
      expect(PLAN_TIERS.filter((t) => shown(t).includes(BOOKING_BRANDING_LINE))).toEqual(['pro'])
      void tier
    }
    const rows = Object.fromEntries(planComparisonRows(ON).map((row) => [row.label, row.values]))
    for (const tier of PLAN_TIERS) {
      expect(rows['Searchable history (semantic search)'][tier] === 'Included').toBe(planIncludesCapability(tier, 'knowledgeSearch'))
      expect(rows['Booking page branding (logo & background)'][tier] === 'Included').toBe(planIncludesCapability(tier, 'bookingBranding'))
      expect(rows['Shareable booking link'][tier]).toBe('Included')
    }
  })

  it('TC-PRC-CARD-06: the desktop companion comes from TIER_CAPABILITIES: Plus card, Pro adds asking it, Free shows —', () => {
    const shown = (tier: (typeof PLAN_TIERS)[number]) => planCardContent(tier, ON).features.map((line) => line.text)
    expect(PLAN_TIERS.filter((tier) => planIncludesCapability(tier, 'desktopCompanion'))).toEqual(['pro', 'max'])
    // Shown once, on the lowest plan with it; Pro inherits it and adds asking next to searchable history.
    expect(PLAN_TIERS.filter((tier) => shown(tier).includes(DESKTOP_COMPANION_LINE))).toEqual(['pro'])
    expect(PLAN_TIERS.filter((tier) => shown(tier).includes(COMPANION_ASK_LINE))).toEqual(['max'])
    const pro = shown('max')
    expect(pro.indexOf(COMPANION_ASK_LINE)).toBe(pro.indexOf(SEARCHABLE_HISTORY_LINE) + 1)
    expect(planCardContent('max', OFF).features.map((line) => line.text)).toContain(COMPANION_ASK_LINE)
    for (const features of [ON, OFF]) {
      const rows = Object.fromEntries(planComparisonRows(features).map((row) => [row.label, row.values]))
      expect(rows['Desktop calendar companion (Mac & Windows)']).toEqual({ free: '—', pro: 'Included', max: 'Included' })
    }
  })

  it('TC-PRC-CARD-07: the pricing FAQ explains the calendar companion and its plans from the catalog', () => {
    const page = readFileSync(new URL('../../app/(marketing)/pricing/page.tsx', import.meta.url), 'utf8')
    expect(page).toContain("q: 'What is the calendar companion?'")
    const answer = page.slice(page.indexOf("q: 'What is the calendar companion?'")).split('\n')[1]
    expect(answer).toContain('${PLAN_CATALOG.pro.name} and ${PLAN_CATALOG.max.name}')
    expect(answer).toMatch(/on \$\{PLAN_CATALOG\.max\.name\} you can ask it about past meetings/)
    expect(answer).not.toMatch(/\b(Plus|Pro|Free)\b/)
  })

  it('TC-PRC-CARD-05: "Unlimited notes" is derived from the catalog and shown once (paid cards inherit it)', () => {
    for (const tier of PLAN_TIERS) expect(PLAN_CATALOG[tier].weekly.notes).toBeNull()
    const shown = (tier: (typeof PLAN_TIERS)[number]) => planCardContent(tier, ON).features.map((line) => line.text)
    expect(PLAN_TIERS.filter((tier) => shown(tier).includes(UNLIMITED_NOTES_LINE))).toEqual(['free'])
    for (const tier of PLAN_TIERS) expect(shown(tier).join('\n')).not.toMatch(/\d+ new notes?/)
    const rows = Object.fromEntries(planComparisonRows(ON).map((row) => [row.label, row.values]))
    expect(rows['Notes / week']).toEqual({ free: 'Unlimited', pro: 'Unlimited', max: 'Unlimited' })
  })

  it('TC-PRC-CARD-04: upgrade prompt highlights compare Plus and Pro from the catalog', () => {
    expect(upgradeHighlights('pro')).toEqual([
      '8 recorded meetings / week',
      '75 transcription minutes / week',
      '60 AI scheduling requests / week',
      '4 YouTube video summaries / week',
      'Custom booking page (logo & background)',
    ])
    expect(upgradeHighlights('max')[0]).toBe('20 recorded meetings / week')
    expect(upgradeHighlights('max')).toContain(SEARCHABLE_HISTORY_LINE)
    expect(upgradeHighlights('max')).not.toContain(BOOKING_BRANDING_LINE)
  })
})

describe('pricing video rows follow the server flag (MTG-018)', () => {
  const VIDEO_TEXT = /YouTube|playlist/i

  it('TC-VID-PRICE-01: cards and comparison rows list YouTube/playlist lines only when video summaries are on', () => {
    for (const tier of PLAN_TIERS) {
      const off = planCardContent(tier, OFF).features.map((line) => line.text)
      const on = planCardContent(tier, ON).features.map((line) => line.text)
      expect(off.filter((text) => VIDEO_TEXT.test(text))).toEqual([])
      // Turning the flag off removes exactly the video lines and nothing else.
      expect(on.filter((text) => !VIDEO_TEXT.test(text))).toEqual(off)
    }
    expect(planCardContent('pro', ON).features.filter((line) => VIDEO_TEXT.test(line.text))).toHaveLength(2)
    expect(planCardContent('max', ON).features.filter((line) => VIDEO_TEXT.test(line.text))).toHaveLength(2)

    const offRows = planComparisonRows(OFF).map((row) => row.label)
    const onRows = planComparisonRows(ON).map((row) => row.label)
    expect(offRows.filter((label) => VIDEO_TEXT.test(label))).toEqual([])
    expect(onRows.filter((label) => VIDEO_TEXT.test(label))).toEqual(['YouTube summaries / week', 'Playlist ingestions / week'])
    expect(onRows.filter((label) => !VIDEO_TEXT.test(label))).toEqual(offRows)
  })

  it('TC-VID-PRICE-02: the pricing page passes the server flag to every card and the comparison table', () => {
    const page = readFileSync(new URL('../../app/(marketing)/pricing/page.tsx', import.meta.url), 'utf8')
    expect(page).toContain('const features: PlanFeatureOptions = { videoSummaries: isVideoSummariesEnabledOnServer() }')
    expect(page).toContain('planComparisonRows(features)')
    // Rendered per request, so a runtime flag change reaches the page without a rebuild.
    expect(page).toContain("export const dynamic = 'force-dynamic'")
    const cardCalls = page.match(/planCardContent\(([^)]*)\)/g) ?? []
    expect(cardCalls.length).toBeGreaterThan(0)
    for (const call of cardCalls) expect(call).toMatch(/, features\)$/)
    // No hand-written video rows bypass the flag.
    expect(page).not.toMatch(/weekly\.(youtubeSummaries|playlists)/)
  })
})
