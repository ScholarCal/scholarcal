import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CTASection } from './CTASection'

// CTASection relies on the automatic JSX runtime, which Vitest doesn't apply here.
vi.stubGlobal('React', React)

const cta = { label: 'Get Started Free', href: '/auth/signin' }

describe('SEO-010: alternating call to action', () => {
  it('puts both messages in one card with one set of buttons', () => {
    const html = renderToStaticMarkup(
      <CTASection heading="First" description="One" alternate={{ heading: 'Second', description: 'Two' }} cta={cta} />,
    )
    for (const text of ['First', 'One', 'Second', 'Two']) expect(html).toContain(`>${text}<`)
    expect(html.match(/marketing-cta-panel-gold/g)).toHaveLength(1)
    expect(html.match(/Get Started Free/g)).toHaveLength(1)
    expect(html.match(/marketing-cta-message/g)).toHaveLength(2)
  })

  it('does not animate a card with one message', () => {
    expect(renderToStaticMarkup(<CTASection heading="Only" cta={cta} />)).not.toContain('marketing-cta-message')
  })

  it('home shows one card that keeps both messages', () => {
    const page = readFileSync('app/(marketing)/page.tsx', 'utf8')
    expect(page.match(/<CTASection/g)).toHaveLength(1)
    expect(page).toContain('Ready to delegate your schedule to ScholarCal?')
    expect(page).toContain("heading: 'Plan your next week'")
  })
})
