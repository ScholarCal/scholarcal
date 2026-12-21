import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StreamingText } from './StreamingText'
import { AppPurpose } from './AppPurpose'

// SEC-008: Google OAuth verification reads the public home page and privacy
// policy without running client JS. These pin what must be in that HTML.

describe('SEC-008 Google OAuth verification surfaces', () => {
  it('server-renders the complete hero title and subtitle (no empty <h1>)', () => {
    const html = renderToStaticMarkup(
      <StreamingText title="Meet ScholarCal: your personal AI scheduling agent." subtitle="ScholarCal unifies your calendars." />,
    )
    expect(html).toContain('<span class="sr-only">Meet ScholarCal: your personal AI scheduling agent.</span>')
    expect(html).toContain('<span class="sr-only">ScholarCal unifies your calendars.</span>')
  })

  it('every marketing page carries a one-line, server-rendered Google data notice in the footer (not a mid-page block)', () => {
    const html = renderToStaticMarkup(<AppPurpose />)
    expect(html).toContain('ScholarCal&#x27;s use of Google data')
    expect(html).toContain('Google API Services User Data Policy')
    expect(html).toContain('Limited Use')
    expect(html).toContain('generate images of')
    expect(html).toContain('train AI models')
    expect(html).toContain('href="/privacy#google-user-data"')

    const footer = fs.readFileSync(path.join(process.cwd(), 'src/components/marketing/MarketingFooter.tsx'), 'utf8')
    expect(footer).toContain('<AppPurpose />')
    const page = fs.readFileSync(path.join(process.cwd(), 'app/(marketing)/page.tsx'), 'utf8')
    expect(page).not.toContain('<AppPurpose />')
    // The hero carries the app name and purpose in server HTML.
    expect(page).toContain('your personal AI scheduling agent')
  })

  it('privacy policy has a Google user data section with scopes, AI use and Limited Use', () => {
    // Read the page source: the vitest '@' alias does not map '@/components' to
    // src/, so the layout import cannot be resolved here. The section is static JSX.
    const html = fs.readFileSync(path.join(process.cwd(), 'app/(marketing)/privacy/page.tsx'), 'utf8').replace(/\s+/g, ' ')
    expect(html).toContain('id="google-user-data"')
    for (const scope of ['calendar', 'gmail.send', 'gmail.compose', 'gmail.readonly', 'gmail.modify']) {
      expect(html).toContain(`<code>${scope}</code>`)
    }
    expect(html).toContain('Google API Services User Data Policy')
    expect(html).toContain('Limited Use requirements')
    expect(html).toContain('non-personalized AI or machine-learning')
    expect(html).toContain('non-consensual imagery')
  })

  it('never claims disconnecting deletes data (disconnect only revokes access)', () => {
    for (const rel of [
      'app/(marketing)/page.tsx',
      'app/(marketing)/enterprise/page.tsx',
      'app/(marketing)/security/page.tsx',
      'app/(marketing)/privacy/page.tsx',
      'src/components/marketing/world/SetupRail.tsx',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\s+/g, ' ')
      expect(src).not.toMatch(/deletion on disconnect|Disconnect = Delete|sync state are deleted|disconnecting deletes|revokes the stored tokens/)
    }
  })
})
