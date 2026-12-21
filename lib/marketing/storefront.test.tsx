import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WORLD_SECTIONS } from '../../src/components/marketing/world/worldConfig'

const source = (path: string) => readFileSync(path, 'utf8')
const home = source('app/(marketing)/page.tsx')
const components = 'src/components/marketing/'

describe('SEO-001 storefront', () => {
  it('leads with scheduling and A2A together and repeats the promise in World', () => {
    const title = 'Give your agent a calendar.'
    expect(WORLD_SECTIONS.at(-1)?.title).toBe(title)
    const hero = home.slice(home.indexOf('<Hero'), home.indexOf('<BringYourAgent'))
    expect(hero).toContain(title)
    expect(hero).toMatch(/agentLink=\{\{[^}]*Connect it\.[^}]*'\/agents'/)
    expect(hero).toContain('CalendarCompanion')
    expect(source(components + 'world/SetupRail.tsx')).toContain('A2A')
    for (const feature of ['Canvas', 'Google', 'Outlook', 'reminders', 'booking link', 'record', 'summar', 'desktop companion', 'iPhone']) {
      expect(home.toLowerCase()).toContain(feature.toLowerCase())
    }
  })

  it('links the guide from both menus, docs and the home agent section', () => {
    for (const path of ['MarketingHeader.tsx', 'MarketingFooter.tsx', 'world/BringYourAgent.tsx']) {
      expect(source(components + path)).toContain('/agents')
    }
    expect(source('app/(marketing)/docs/page.tsx')).toContain('/agents')
  })
})

describe('SEO-002 agent discovery', () => {
  it('server-renders the connection links and distinguishes live jobs from contracts', async () => {
    const { default: Agents } = await import('../../app/(marketing)/agents/page')
    const html = renderToStaticMarkup(<Agents />)
    for (const term of ['Agent2Agent', '/api/a2a', '/api/mcp', '/openapi.yaml', '/skill.md', '/.well-known/agent-card.json',
      'verified', 'Codex', 'Claude', 'Hermes', 'ChatGPT', '/auth/signin']) {
      expect(html.toLowerCase()).toContain(term.toLowerCase())
    }
    // Contracts are one roadmap line, never a live capability (SEO-006).
    expect(html).toMatch(/On the roadmap, not available yet: task contracts/)
    expect(html).not.toMatch(/smart contract|marketplace|milestone/i)
    expect(html).toContain('You confirm the meeting')
    expect(html).toContain('never your calendar')
    expect(html).toContain('agent:read')
    expect(html).toContain('agent:write')
    expect(home).toContain('<BringYourAgent')
    expect(source(components + 'world/BringYourAgent.tsx')).toContain('<AgentCapabilities')
  })

  it('answers literal FAQ questions in the HTML and identical structured data', async () => {
    const { default: Agents } = await import('../../app/(marketing)/agents/page')
    const html = renderToStaticMarkup(<Agents />)
    const scripts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]))
    const faq = scripts.find(s => s['@type'] === 'FAQPage')
    expect(scripts.some(s => s['@type'] === 'SoftwareApplication')).toBe(true)
    for (const name of ['Does ScholarCal support A2A?', 'Can my AI agent use ScholarCal?', 'Does ScholarCal have an MCP server?']) {
      const answer = faq.mainEntity.find((q: { name: string }) => q.name === name).acceptedAnswer.text
      expect(answer).toMatch(/^Yes\b/)
      expect(html.replace(/<script.*?<\/script>/g, '')).toContain(name)
      expect(html.replace(/<script.*?<\/script>/g, '')).toContain(answer)
    }
  })

  it('sets separate canonical and social URLs, plus organization and app data on home', async () => {
    const { metadata } = await import('../../app/(marketing)/agents/page')
    expect(metadata.alternates?.canonical).toBe('https://scholarcal.com/agents')
    expect(metadata.openGraph?.url).toBe(metadata.alternates?.canonical)
    expect(metadata.description).toContain('A2A')
    expect(source('app/layout.tsx')).not.toMatch(/canonical:\s*['"]\/['"]/)
    expect(home).toContain("storefrontMetadata('/'")
    const { storefrontMetadata } = await import('./storefront')
    const root = storefrontMetadata('/', 'ScholarCal', 'Scheduling')
    expect(root.alternates?.canonical).toBe('https://scholarcal.com/')
    expect(root.openGraph?.url).toBe(root.alternates?.canonical)
    expect(home).toContain('Organization')
    expect(home).toContain('softwareApplication')
  })
})
