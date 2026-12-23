import { existsSync, readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { streamHero } from '../../src/components/marketing/StreamingText'
import { HOME_PILLARS, HomePillars } from '../../src/components/marketing/HomePillars'
import { CHROME_WEB_STORE_LISTING_URL, chromeExtensionListingUrl } from '../../src/lib/chromeExtension'
import { AGENT_ROADMAP_LINE, AgentCapabilities } from '../../src/components/marketing/AgentCapabilities'
import { MarketingFooter } from '../../src/components/marketing/MarketingFooter'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Only reached by paths that are NOT public: a signed-out visitor.
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}))

const source = (path: string) => readFileSync(path, 'utf8')
const TAGLINE = 'ScholarCal is the calendar you and your AI agent both use.'
const LISTING = 'https://chromewebstore.google.com/detail/scholarcal/dlnojjgoogbklmehifhnhomgidbindjj'

describe('SEO-004 findable front door', () => {
  it('gives every sitemap page its own canonical URL instead of home', async () => {
    const { default: sitemap } = await import('../../app/sitemap')
    const paths = (await sitemap()).map(entry => new URL(entry.url).pathname)
    expect(paths).toContain('/help')
    for (const path of paths) {
      if (path === '/' || path === '/agents') continue // storefrontMetadata, covered in SEO-002
      if (path.startsWith('/blog/')) continue // post canonicals come from blog_posts, covered in BLG-003
      if (path === '/learn') {
        const { metadata } = await import('../../app/(marketing)/learn/page')
        expect(metadata.alternates?.canonical, path).toBe(path)
        continue
      }
      if (path.startsWith('/learn/')) {
        const { generateMetadata } = await import('../../app/(marketing)/learn/[slug]/page')
        const metadata = await generateMetadata({ params: Promise.resolve({ slug: path.slice('/learn/'.length) }) })
        expect(metadata.alternates?.canonical, path).toBe(path)
        continue
      }
      const dir = `app/(marketing)${path}`
      const files = [`${dir}/page.tsx`, `${dir}/layout.tsx`].filter(existsSync)
      const canonical = files.map(source).join('\n').match(/canonical:\s*'([^']+)'/)
      expect(canonical?.[1], path).toBe(path)
    }
    expect(source('app/layout.tsx')).not.toMatch(/canonical/)
  })

  it('serves the Help Center to signed-out visitors without opening look-alike app paths', async () => {
    const { middleware } = await import('../../middleware')
    const help = await middleware(new NextRequest('https://scholarcal.com/help'))
    expect(help.headers.get('location')).toBeNull()
    expect(help.headers.get('x-middleware-next')).toBe('1')
    const lookalike = await middleware(new NextRequest('https://scholarcal.com/helpdesk'))
    expect(lookalike.headers.get('location')).toContain('/auth/signin')
    // The page is static copy: no data fetching, auth or user lookups.
    expect(source('app/(marketing)/help/page.tsx')).not.toMatch(/supabase|cookies\(|fetch\(|getUser|session/i)
  })

  it('tells Help Center visitors that agents reply to support tickets', () => {
    const page = source('app/(marketing)/help/page.tsx')
    expect(page).toContain('Our agents reply to support tickets.')
    expect(page).not.toContain('reach our support team')
  })

  it('links the live Chrome Web Store listing on /download instead of "Coming soon"', () => {
    expect(CHROME_WEB_STORE_LISTING_URL).toBe(LISTING)
    expect(chromeExtensionListingUrl(undefined)).toBe(LISTING)
    expect(chromeExtensionListingUrl('https://evil.test/x')).toBe(LISTING)
    const page = source('app/(marketing)/download/page.tsx')
    expect(page).toContain('chromeExtensionListingUrl(')
    expect(page).not.toContain('Coming soon')
  })

  it('includes the tagline in default metadata, home, /agents, World, JSON-LD and llms.txt', () => {
    const layout = source('app/layout.tsx')
    expect(layout.split(TAGLINE).length - 1).toBe(3) // description, Open Graph, Twitter
    for (const file of ['app/(marketing)/page.tsx', 'app/(marketing)/agents/page.tsx', 'lib/marketing/storefront.tsx']) {
      expect(source(file), file).toContain(TAGLINE)
    }
    expect(source('public/llms.txt')).toContain(`> ${TAGLINE}`)
    const world = source('app/(marketing)/world/page.tsx')
    expect(world).toContain('The calendar you and your AI agent both use')
    expect(world).toContain('The ScholarCal World — Fly Through an Agent-Run Calendar')
  })
})

describe('SEO-005 home hero and pillars', () => {
  const home = source('app/(marketing)/page.tsx')
  const hero = home.slice(home.indexOf('<Hero'), home.indexOf('/>', home.indexOf('rightSlot')))

  it('keeps the headline, adds the sub-line and the first-screen agent link', () => {
    expect(hero).toContain('title="Give your agent a calendar."')
    expect(hero).toContain('subtitle="No agent yet? ScholarCal comes with one. It plans your week from Canvas, Google and Outlook, and it asks before it writes."')
    expect(hero).toContain("agentLink={{ label: 'Already run Claude, Codex or your own agent? Connect it.', href: '/agents' }}")
    const heroComponent = source('src/components/marketing/Hero.tsx')
    expect(heroComponent.match(/agentLink\.href/g)).toHaveLength(2) // both hero layouts render it
  })

  it('shows Plan, Remember and Delegate right after the hero with live proof only', () => {
    expect(HOME_PILLARS.map(p => p.title)).toEqual(['Plan', 'Remember', 'Delegate'])
    expect(home.indexOf('<HomePillars />')).toBeGreaterThan(home.indexOf('<Hero'))
    expect(home.indexOf('<HomePillars />')).toBeLessThan(home.indexOf('<BringYourAgent'))
    const html = renderToStaticMarkup(<HomePillars />)
    for (const text of ['Say what you need and it finds the time.', 'Get the notes, the action items and the flashcards.',
      'It can only do what you allow.', 'Canvas, Google and Outlook sync', 'One-tap approvals']) {
      expect(html).toContain(text)
    }
    expect(html).not.toMatch(/contract|marketplace|coming soon|early access|open network|hardware|ESP32/i)
  })
})

describe('SEO-007 rotating home hero', () => {
  const first = {
    title: 'Give your agent a calendar.',
    subtitle: 'No agent yet? ScholarCal comes with one. It plans your week from Canvas, Google and Outlook, and it asks before it writes.',
  }
  const introduction = {
    title: 'Meet ScholarCal: your personal AI scheduling agent.',
    subtitle: 'ScholarCal unifies your calendars, drafts and cleans email replies, and helps you schedule faster with less back-and-forth.',
  }

  it('wires both pairs to the hero and keeps the OAuth introduction outside the animation', () => {
    const home = source('app/(marketing)/page.tsx')
    const hero = home.slice(home.indexOf('<Hero'), home.indexOf('<HomePillars'))
    const intro = home.slice(home.indexOf('const introduction'), home.indexOf('export default'))
    expect(hero).toContain(`title="${first.title}"`)
    expect(hero).toContain(`subtitle="${first.subtitle}"`)
    expect(hero).toContain('alternate={introduction}')
    expect(intro).toContain(`title: '${introduction.title}'`)
    expect(intro).toContain(`subtitle: '${introduction.subtitle}'`)
    expect(home.replace(/\s+/g, ' ')).toContain('<p className="sr-only"> {introduction.title} {introduction.subtitle} </p>')
    expect(source('src/components/marketing/Hero.tsx')).toMatch(/<StreamingText\s+[^>]*alternate=\{alternate\}/)
  })

  it.each([false, true])('cycles complete pairs unless motion is paused (%s)', paused => {
    vi.useFakeTimers()
    const complete: typeof first[] = []
    const stop = streamHero({ ...first, alternate: introduction }, paused, ({ copy, length }) => {
      if (length === copy.title.length + copy.subtitle.length) complete.push(copy)
    })
    try {
      vi.advanceTimersByTime(25_000)
      expect(complete).toEqual(paused ? [first] : [first, introduction, first])
      if (paused) expect(vi.getTimerCount()).toBe(0)
    } finally {
      stop()
      vi.useRealTimers()
    }
  })
})

describe('SEO-006 two doors and honest agent wording', () => {
  const home = source('app/(marketing)/page.tsx')
  const OPEN_PROTOCOLS = 'built on open protocols; any agent you authorize can use your calendar'

  it('moves For business out of the home hero and into the footer', () => {
    expect(home).not.toContain('For business')
    expect(home).not.toContain("'/enterprise'")
    const footer = renderToStaticMarkup(<MarketingFooter />)
    expect(footer).toMatch(/<a [^>]*href="\/enterprise"[^>]*>For business<\/a>/)
  })

  it('never says smart contract, open network or anyone can join on marketing pages or llms.txt', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(tsx?|txt|md)$/.test(name) && !/\.test\./.test(name)) files.push(path)
      }
    }
    walk('app/(marketing)')
    walk('src/components/marketing')
    files.push('public/llms.txt')
    expect(files.length).toBeGreaterThan(20)
    for (const file of files) {
      expect(source(file), file).not.toMatch(/smart[ -]?contract|open (A2A )?network|anyone can join|any agent can join/i)
    }
  })

  it('says built on open protocols on /agents, the shared agent section, /product and llms.txt', () => {
    for (const file of ['app/(marketing)/agents/page.tsx', 'src/components/marketing/world/BringYourAgent.tsx',
      'app/(marketing)/product/page.tsx', 'public/llms.txt']) {
      expect(source(file).toLowerCase(), file).toContain(OPEN_PROTOCOLS)
    }
  })

  it('keeps contracts to one roadmap line on /agents and off home', async () => {
    expect(AGENT_ROADMAP_LINE).toMatch(/^On the roadmap, not available yet: task contracts, signed agreements/)
    // The capabilities block is shared with home, so it must carry no contract copy.
    expect(renderToStaticMarkup(<AgentCapabilities />)).not.toMatch(/contract|agreement|coming soon/i)
    for (const file of ['app/(marketing)/page.tsx', 'src/components/marketing/world/BringYourAgent.tsx',
      'src/components/marketing/HomePillars.tsx']) {
      expect(source(file), file).not.toMatch(/contract|AgentRoadmap/i)
    }
    const { default: Agents } = await import('../../app/(marketing)/agents/page')
    const html = renderToStaticMarkup(<Agents />)
    expect(html.split('task contracts').length - 1).toBe(1)
    expect(html.match(/contract/gi)).toHaveLength(1)
  })
})
