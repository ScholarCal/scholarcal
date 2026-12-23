import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// SEO-012: /enterprise sells organization workspaces on one managed,
// multi-tenant platform, not a forked private build.
const src = fs
  .readFileSync(path.join(process.cwd(), 'app/(marketing)/enterprise/page.tsx'), 'utf8')
  .replace(/\s+/g, ' ')

describe('SEO-012 /enterprise copy', () => {
  it('TC-SEO-012-01: never describes forking or branching ScholarCal', () => {
    expect(src).not.toMatch(/\bfork/i)
    expect(src).not.toMatch(/GitFork/)
    expect(src).not.toMatch(/an actual build|tuned ScholarCal/i)
  })

  it('TC-SEO-012-02: positions a managed multi-tenant platform with two deployment options', () => {
    expect(src).toContain('Your organization. Your agents. Your ScholarCal.')
    expect(src).toMatch(/multi-tenant/)
    expect(src).toContain("name: 'Managed Cloud'")
    expect(src).toContain("name: 'Dedicated Enterprise'")
    expect(src).toContain('Built on open protocols; any agent you authorize can use your calendar')
  })

  it('TC-SEO-012-03: labels unbuilt workspace domains as early access and keeps both contact paths', () => {
    expect(src).toContain('Organization subdomain (early access)')
    expect(src).toContain('Custom domain (early access)')
    expect(src).toContain('<EnterpriseBooking />')
    expect(src).toContain('<ContactForm source="enterprise" />')
  })
})
