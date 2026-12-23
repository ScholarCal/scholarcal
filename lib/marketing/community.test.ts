import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFileSync(path, 'utf8')

describe('MKT-008 Discord community', () => {
  it('uses the confirmed invitation', () => {
    expect(source('lib/brand/community.ts')).toContain('https://discord.gg/cKxeYm4JDy')
  })

  it.each([['MarketingHeader', 2], ['Hero', 1], ['MarketingFooter', 1]] as const)(
    'opens the shared invite safely from %s',
    (component, count) => {
      const text = source(`src/components/marketing/${component}.tsx`)
      const links = text.match(/<a\s[^>]*href=\{DISCORD_INVITE_URL\}[^>]*>/g) ?? []
      expect(links).toHaveLength(count)
      for (const link of links) {
        expect(link).toContain('target="_blank"')
        expect(link).toContain('rel="noopener noreferrer"')
      }
    },
  )

  it('adds a home action alongside both rotating introductions and existing buttons', () => {
    const home = source('app/(marketing)/page.tsx')
    expect(home).toContain('Give your agent a calendar.')
    expect(home).toContain('Meet ScholarCal: your personal AI scheduling agent.')
    expect(home).toContain('alternate={introduction}')
    expect(home).toContain('Try ScholarCal Free')
    expect(home).toContain('Download Desktop App')
    expect(home).toContain('showDiscord')
    expect(source('src/components/marketing/Hero.tsx')).toContain('Join the Discord')
  })
})
