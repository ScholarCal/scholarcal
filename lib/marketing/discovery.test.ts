import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('SEO-003 signed-out discovery', () => {
  it('publishes the same authenticated A2A service under both card names', async () => {
    const legacy = await import('../../app/.well-known/agent.json/route')
    const current = await import('../../app/.well-known/agent-card.json/route')
    const request = new Request('https://scholarcal.com/.well-known/agent-card.json')
    const response = await current.GET(request)
    expect(response.headers.get('content-type')).toContain('application/json')
    const card = await response.json()
    expect(card).toEqual(await (await legacy.GET(request)).json())
    expect(card.url).toMatch(/\/api\/a2a$/)
    expect(card.security).toContainEqual({ clawdentity: [] })
  })

  it('applies private exclusions to every crawler group', async () => {
    const { default: robots } = await import('../../app/robots')
    const { rules, sitemap } = robots()
    expect(sitemap).toBe('https://scholarcal.com/sitemap.xml')
    const groups = [rules].flat()
    for (const bot of ['*', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) {
      const group = groups.find(g => [g.userAgent].flat().includes(bot))
      expect(group?.allow).toBe('/')
      expect(group?.disallow).toEqual(expect.arrayContaining(['/api/', '/dashboard', '/settings', '/contacts', '/book/', '/i/']))
    }
  })

  it('lists public pages and omits private routes and bearer links', async () => {
    const { default: sitemap } = await import('../../app/sitemap')
    const urls = (await sitemap()).map(entry => entry.url)
    expect(urls).toEqual(expect.arrayContaining(['https://scholarcal.com/', 'https://scholarcal.com/agents']))
    for (const url of urls) expect(new URL(url).pathname).not.toMatch(/^\/(api|dashboard|settings|auth|book|i|join)\b/)
  })

  it('gives agents the protocol, tool and setup URLs as plain text', () => {
    const guide = readFileSync('public/llms.txt', 'utf8')
    expect(guide).toMatch(/^# ScholarCal/)
    for (const path of ['/agents', '/api/a2a', '/api/mcp', '/openapi.yaml', '/skill.md', '/.well-known/agent-card.json']) {
      expect(guide).toContain('https://scholarcal.com' + path)
    }
  })
})
