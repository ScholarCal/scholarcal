import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { INSTALL_COMMANDS } from '../../lib/installCommands'
import { InstallCommands } from './InstallCommands'

/** Checked against registry.npmjs.org on 2026-12-22. Add a name only once it is published. */
const PUBLISHED = ['@scholarcal/mcp', 'scholar-coordination']

describe('SEO-009 / TRM-010: install commands', () => {
  it('shows ScholarCal, Scholar Coordination and the API, each with its command and a link', () => {
    const html = renderToStaticMarkup(<InstallCommands />)
    expect(html).toContain('npx -y @scholarcal/mcp')
    expect(html).toContain('npx scholar-coordination --help')
    expect(html).toContain('https://scholarcal.com/api/public/v1/usage')
    expect(html).toContain('href="/docs/api"')
    expect(html.match(/aria-label="Copy the /g)).toHaveLength(INSTALL_COMMANDS.length)
  })

  it('only runs packages that are on npm', () => {
    for (const { command, npmPackage } of INSTALL_COMMANDS) {
      const name = command.match(/^npx (?:-y )?(\S+)/)?.[1]
      expect(name, command).toBe(npmPackage)
      if (name) expect(PUBLISHED).toContain(name)
    }
  })

  it('is on /download, /agents, /docs and home, and home links the Chrome extension', () => {
    for (const page of ['download/page.tsx', 'agents/page.tsx', 'docs/page.tsx', 'page.tsx']) {
      expect(readFileSync(`app/(marketing)/${page}`, 'utf8'), page).toContain('<InstallCommands />')
    }
    expect(readFileSync('app/(marketing)/page.tsx', 'utf8')).toContain('href={chromeExtensionListingUrl(')
  })
})
