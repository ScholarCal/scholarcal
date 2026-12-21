import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8')

describe('ProductPage content contract', () => {
  it('consolidates conflict checking and sync into their owning capabilities', () => {
    expect(source).toContain('The assistant handles conflict checking')
    expect(source).toContain('Incremental sync keeps every source current')
    expect(source).not.toContain('title="Conflict Detection"')
    expect(source).not.toContain('title="Reliable Sync"')
  })

  it('SEO-006: shows two doors, students and people who already run an agent, beside the five audiences', () => {
    expect(source).toContain('Two ways in')
    expect(source).toContain("title: 'Students'")
    expect(source).toContain("title: 'You already run an agent'")
    expect(source).toContain("href: '/agents'")
    // The audience section #130 removed is back next to the two doors (owner: never remove copy).
    expect(source).toContain('Built for everyone')
    for (const audience of ['title="Students"', 'title="Professionals"', 'title="Teams"', 'title="Families"', 'title="Developers"']) {
      expect(source).toContain(audience)
    }
    expect(source).toContain('sm:col-span-6 sm:col-start-4')
  })

  it('uses gold for the high-intent conversion action', () => {
    expect(source).toContain("primaryTone=\"gold\"")
    expect(source).toContain("cta={{ label: 'Get Started Free'")
  })
})
