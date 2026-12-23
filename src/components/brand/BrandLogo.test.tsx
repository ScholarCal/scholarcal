import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BrandLogo } from './BrandLogo'

describe('BrandLogo', () => {
  it('renders the color lockup with live ScholarCal text', () => {
    const html = renderToStaticMarkup(<BrandLogo />)

    expect(html).toContain('data-brand-logo="lockup"')
    expect(html).toContain('data-brand-tone="color"')
    expect(html).toContain('/images/brand/scholarcal-agent-orbit.png')
    expect(html).toContain('/images/brand/scholarcal-agent-orbit-animated.webp')
    expect(html).toContain('prefers-reduced-motion: no-preference')
    expect(html).toContain('ScholarCal')
    expect(html).toContain('alt=""')
  })

  it('gives a standalone mark an accessible name', () => {
    const html = renderToStaticMarkup(
      <BrandLogo variant="mark" tone="light" size={24} />,
    )

    expect(html).toContain('data-brand-logo="mark"')
    expect(html).toContain('/images/brand/scholarcal-agent-orbit-light.png')
    expect(html).toContain('alt="ScholarCal logo"')
    expect(html).toContain('width="24"')
    expect(html).not.toContain('>ScholarCal</span>')
  })

  it('can render a static color mark when animation is inappropriate', () => {
    const html = renderToStaticMarkup(
      <BrandLogo variant="mark" animated={false} />,
    )

    expect(html).toContain('/images/brand/scholarcal-agent-orbit.png')
    expect(html).not.toContain('/images/brand/scholarcal-agent-orbit-animated.webp')
  })

  it('TC-BRD-TM-01: marks the wordmark with ™, hidden from screen readers, and never claims ®', () => {
    const html = renderToStaticMarkup(<BrandLogo />)

    expect(html).toMatch(/ScholarCal<sup aria-hidden="true"[^>]*>™<\/sup>/)
    expect(html).not.toContain('®')
  })
})
