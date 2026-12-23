import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MarketingFooter } from './MarketingFooter'

describe('MarketingFooter', () => {
  it('rotates every footer tagline and never collapses them to one (Ethan, Dec 20)', () => {
    const html = renderToStaticMarkup(<MarketingFooter />)

    for (const line of [
      'The smartest calendar on the block.',
      'One calendar to rule them all.',
      'The calendar for AI agents.',
      'The calendar you and your AI agent both use.',
    ]) {
      expect(html).toContain(`>${line}</p>`)
    }
    expect(html.match(/marketing-tagline-line /g)).toHaveLength(4)
  })

  it('keeps the agent skill and trust links in the redesigned footer', () => {
    const html = renderToStaticMarkup(<MarketingFooter />)

    expect(html).toContain('href="/scholarcal"')
    expect(html).toContain('href="/security"')
    expect(html).toContain('href="/privacy"')
  })

  it('BLG-005: links the blog once', () => {
    const html = renderToStaticMarkup(<MarketingFooter />)

    expect(html.match(/href="\/blog"/g)).toHaveLength(1)
    expect(html).toContain('>Blog</a>')
  })

  it('TC-BRD-TM-02: states the trademark next to the existing copyright line', () => {
    const html = renderToStaticMarkup(<MarketingFooter />)

    expect(html).toContain('ScholarCal. All rights reserved.')
    expect(html).toContain('ScholarCal™ and the ScholarCal logo are our trademarks.')
  })
})
