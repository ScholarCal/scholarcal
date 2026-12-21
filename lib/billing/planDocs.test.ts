import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { planIncludesCapability } from './capabilities'
import { PLAN_CATALOG } from './planCatalog'

/**
 * PRC-008: the agent onboarding docs (served /skill.md, /openapi.yaml) and the
 * MCP README repeat the plan table for readers that cannot call get_usage.
 * Fail when any of them drifts from PLAN_CATALOG.
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const fmt = (value: number) => (value === 0 ? '—' : value.toLocaleString('en-US'))
const rows: Array<[string, keyof typeof PLAN_CATALOG.free.weekly]> = [
  ['AI scheduling requests', 'aiSchedulingCalls'],
  ['Recorded meetings', 'meetings'],
  ['Transcription minutes', 'transcriptionMinutes'],
  ['YouTube summaries', 'youtubeSummaries'],
  ['Playlist ingestions', 'playlists'],
]

function tableCells(doc: string, label: string): string[] {
  const line = doc.split(/\r?\n/).find((candidate) => candidate.startsWith(`| ${label}`))
  expect(line, label).toBeTruthy()
  return line!.split('|').slice(2, 5).map((cell) => cell.trim())
}

describe('plan tables in agent docs match PLAN_CATALOG (PRC-008)', () => {
  for (const path of ['skills/scholarcal/SKILL.md', 'mcp-server/README.md']) {
    it(`TC-PRC-DOC-01: ${path}`, () => {
      const doc = read(path)
      for (const [label, key] of rows) {
        expect(tableCells(doc, label), `${path} ${label}`).toEqual([
          fmt(PLAN_CATALOG.free.weekly[key] as number),
          fmt(PLAN_CATALOG.pro.weekly[key] as number),
          fmt(PLAN_CATALOG.max.weekly[key] as number),
        ])
      }
      expect(doc).toContain(`$${PLAN_CATALOG.pro.monthlyPrice}/mo, $${PLAN_CATALOG.pro.annualPrice}/yr`)
      expect(doc).toContain(`$${PLAN_CATALOG.max.monthlyPrice}/mo, $${PLAN_CATALOG.max.annualPrice}/yr`)
      const mark = (included: boolean) => (included ? '✓' : '—')
      expect(tableCells(doc, 'Desktop calendar companion'), `${path} companion`).toEqual(
        (['free', 'pro', 'max'] as const).map((plan) => mark(planIncludesCapability(plan, 'desktopCompanion'))),
      )
      expect(doc).toContain('get_usage')
      expect(doc).toContain('/api/mcp')
    })
  }

  it('TC-PRC-DOC-02: the OpenAPI plan summary matches the catalog', () => {
    const doc = read('docs/api/scholarcal-openapi.yaml').replace(/\s+/g, ' ')
    const triple = (key: keyof typeof PLAN_CATALOG.free.weekly) =>
      [PLAN_CATALOG.free, PLAN_CATALOG.pro, PLAN_CATALOG.max]
        .map((plan) => (plan.weekly[key] as number).toLocaleString('en-US'))
        .join(' / ')
    expect(doc).toContain(`AI scheduling requests ${triple('aiSchedulingCalls')}`)
    expect(doc).toContain(`recorded meetings ${triple('meetings')}`)
    expect(doc).toContain(`transcription minutes ${triple('transcriptionMinutes')}`)
    expect(doc).toContain('The desktop calendar companion is included with Plus and Pro')
    expect(doc).toContain('/api/public/v1/usage:')
    expect(doc).toContain('QUOTA_EXCEEDED')
    expect(doc).toContain('UPGRADE_REQUIRED')
  })
})

describe('internal billing runbooks match PLAN_CATALOG (PRC-009)', () => {
  const money = (value: number) => `$${value.toFixed(2)}`
  const tiers = [
    ['free', 'Free'],
    ['pro', 'Plus'],
    ['max', 'Pro'],
  ] as const

  it('TC-PRC-DOC-03: docs/MONETIZATION.md plan table uses Plus/Pro names, catalog prices and limits', () => {
    const doc = read('docs/MONETIZATION.md')
    for (const [key, name] of tiers) {
      const plan = PLAN_CATALOG[key]
      expect(plan.name).toBe(name)
      const line = doc.split(/\r?\n/).find((candidate) => candidate.startsWith(`| ${name} (\`${key}\`) |`))
      expect(line, `${name} row`).toBeTruthy()
      const cells = line!.split('|').slice(2, 8).map((cell) => cell.trim())
      expect(cells).toEqual([
        plan.monthlyPrice === 0 ? '$0' : money(plan.monthlyPrice),
        plan.annualPrice === 0 ? '$0' : money(plan.annualPrice),
        plan.weekly.notes === null ? 'Unlimited' : String(plan.weekly.notes),
        String(plan.weekly.meetings),
        `${plan.weekly.transcriptionMinutes.toLocaleString('en-US')} minutes`,
        String(plan.weekly.aiSchedulingCalls),
      ])
    }
    expect(doc).toContain('Plus and Pro include the desktop calendar companion')
    expect(doc).not.toMatch(/\bPro and Max\b|\bMax accounts?\b|\$8\.99|\$18\.99/)
  })

  it('TC-PRC-DOC-04: docs/app-store-billing.md launch prices match the catalog under the Plus/Pro names', () => {
    const doc = read('docs/app-store-billing.md').replace(/\s+/g, ' ')
    expect(doc).toContain(
      `Plus (\`com.scholarcal.pro.*\`) monthly ${money(PLAN_CATALOG.pro.monthlyPrice)} and annual ${money(PLAN_CATALOG.pro.annualPrice)}`,
    )
    expect(doc).toContain(
      `Pro (\`com.scholarcal.max.*\`) monthly ${money(PLAN_CATALOG.max.monthlyPrice)} and annual ${money(PLAN_CATALOG.max.annualPrice)}`,
    )
    expect(doc).not.toMatch(/\bPro or Max\b|\bMax monthly\b|\$8\.99|\$18\.99/)
  })
})
