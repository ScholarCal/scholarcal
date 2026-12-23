import React from 'react'
import { AppPurpose } from './AppPurpose'
import { DISCORD_INVITE_URL } from '@/lib/brand/community'
import Link from 'next/link'
import { BrandLogo } from '../brand/BrandLogo'
import { Separator } from '../ui/separator'

const FOOTER_SECTIONS = [
  {
    title: 'Product',
    links: [
      { label: 'Features', href: '/product' },
      { label: 'Learn', href: '/learn' },
      { label: 'Pricing', href: '/pricing' },
      { label: 'Integrations', href: '/integrations' },
      { label: 'Download apps', href: '/download' },
      { label: 'Chrome extension', href: '/download#browser-extension' },
    ],
  },
  {
    title: 'Developers',
    links: [
      { label: 'Agents & A2A', href: '/agents' },
      { label: 'Use with your AI agent', href: '/scholarcal' },
      { label: 'Documentation', href: '/docs' },
      { label: 'Help Center', href: '/help' },
      { label: 'API Reference', href: '/docs/api' },
      { label: 'Agent skill', href: '/docs/agent-skills' },
      { label: 'SDK', href: '/docs/sdk' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About', href: '/about' },
      // Business buyers get a footer link, not a hero button (SEO-006).
      { label: 'For business', href: '/enterprise' },
      { label: 'Contact', href: '/contact' },
      { label: 'Changelog', href: '/changelog' },
      { label: 'Blog', href: '/blog' },
    ],
  },
  {
    title: 'Trust',
    links: [
      { label: 'Security', href: '/security' },
      { label: 'Privacy Policy', href: '/privacy' },
      { label: 'Terms of Service', href: '/terms' },
    ],
  },
]

export function MarketingFooter() {
  return (
    <footer data-marketing-footer className="marketing-footer border-t border-white/10 bg-[#070B14] text-[#F7F8FC]">
      <div className="container px-4 py-14 md:px-6 md:py-16">
        <div className="grid gap-14 lg:grid-cols-[minmax(0,1.15fr)_minmax(32rem,1fr)] lg:gap-16">
          <div className="max-w-2xl">
            {/* Static here on purpose. The animated mark is one WebP per
                instance, and each starts its loop when that element loads — the
                header has `priority` so it loads first, which left the header
                and footer marks visibly out of phase with each other. Animating
                only the primary instance removes the mismatch entirely; two
                separate <picture> elements cannot share a clock. */}
            <BrandLogo size={38} animated={false} className="text-xl" />
            {/* Rotating taglines (Ethan): keep every line, never collapse to one. */}
            <div className="marketing-tagline mt-10">
              <p className="sr-only">
                ScholarCal — The smartest calendar on the block. One calendar to rule them all. The calendar for AI agents. The calendar you and your AI agent both use.
              </p>
              <div className="marketing-tagline-stage" aria-hidden="true">
                <p className="marketing-tagline-line marketing-tagline-line-first">
                  The smartest calendar on the block.
                </p>
                <p className="marketing-tagline-line marketing-tagline-line-second">
                  One calendar to rule them all.
                </p>
                <p className="marketing-tagline-line marketing-tagline-line-third">
                  The calendar for AI agents.
                </p>
                <p className="marketing-tagline-line marketing-tagline-line-fourth">
                  The calendar you and your AI agent both use.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-4">
            {FOOTER_SECTIONS.map((section) => (
              <div key={section.title}>
                <h3 className="mb-4 text-sm font-semibold text-white">{section.title}</h3>
                <ul className="space-y-2.5">
                  {section.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className="text-sm text-[#9CA6B8] transition-colors hover:text-white"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <Separator className="my-10 bg-white/10" />
        <div className="mb-6 flex justify-center sm:justify-start">
          <AppPurpose />
        </div>
        <div className="flex flex-col items-center justify-between gap-3 text-center sm:flex-row sm:text-left">
          <div className="space-y-1 text-xs text-[#7E899C]">
            <p>&copy; {new Date().getFullYear()} ScholarCal. All rights reserved.</p>
            <p>ScholarCal™ and the ScholarCal logo are our trademarks.</p>
          </div>
          <div className="flex items-center gap-2">
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center rounded-full border border-white/10 px-3 text-sm text-[#9CA6B8] transition-colors hover:border-[#4F8CFF]/50 hover:bg-[#4F8CFF]/10 hover:text-white"
          >
            Discord ↗
          </a>
          <a
            href="https://x.com/scholar_cal?s=11"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Follow ScholarCal on X"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 text-[#9CA6B8] transition-colors hover:border-[#4F8CFF]/50 hover:bg-[#4F8CFF]/10 hover:text-white"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-3.5 w-3.5 fill-current"
            >
              <path d="M18.9 2h3.3l-7.2 8.2L23.5 22h-6.7l-5.2-6.8L5.6 22H2.3l7.7-8.8L1.8 2h6.8l4.7 6.2L18.9 2Zm-1.2 17.9h1.8L7.6 4H5.7l12 15.9Z" />
            </svg>
          </a>
          <a
            href="https://www.instagram.com/scholarcalendar/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Follow ScholarCal on Instagram"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 text-[#9CA6B8] transition-colors hover:border-[#4F8CFF]/50 hover:bg-[#4F8CFF]/10 hover:text-white"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-current">
              <path d="M12 2.2c3.2 0 3.6 0 4.9.07 1.2.05 1.8.25 2.2.42.6.22 1 .48 1.4.9.43.42.69.83.9 1.4.18.4.38 1 .43 2.2.06 1.3.07 1.7.07 4.9s0 3.6-.07 4.9c-.05 1.2-.25 1.8-.42 2.2-.22.6-.48 1-.9 1.4-.42.43-.83.69-1.4.9-.4.18-1 .38-2.2.43-1.3.06-1.7.07-4.9.07s-3.6 0-4.9-.07c-1.2-.05-1.8-.25-2.2-.42-.6-.22-1-.48-1.4-.9-.43-.42-.69-.83-.9-1.4-.18-.4-.38-1-.43-2.2C2.2 15.6 2.2 15.2 2.2 12s0-3.6.07-4.9c.05-1.2.25-1.8.42-2.2.22-.6.48-1 .9-1.4.42-.43.83-.69 1.4-.9.4-.18 1-.38 2.2-.43C8.4 2.2 8.8 2.2 12 2.2Zm0 1.8c-3.1 0-3.5 0-4.7.07-1.1.05-1.7.24-2.1.4-.5.2-.9.44-1.3.83-.39.4-.63.8-.83 1.3-.16.4-.35 1-.4 2.1C2.6 8.5 2.6 8.9 2.6 12s0 3.5.07 4.7c.05 1.1.24 1.7.4 2.1.2.5.44.9.83 1.3.4.39.8.63 1.3.83.4.16 1 .35 2.1.4 1.2.07 1.6.07 4.7.07s3.5 0 4.7-.07c1.1-.05 1.7-.24 2.1-.4.5-.2.9-.44 1.3-.83.39-.4.63-.8.83-1.3.16-.4.35-1 .4-2.1.07-1.2.07-1.6.07-4.7s0-3.5-.07-4.7c-.05-1.1-.24-1.7-.4-2.1-.2-.5-.44-.9-.83-1.3-.4-.39-.8-.63-1.3-.83-.4-.16-1-.35-2.1-.4C15.5 4 15.1 4 12 4Zm0 3.1a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8Zm0 1.8a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2Zm5.1-2.5a1.15 1.15 0 1 1 0 2.3 1.15 1.15 0 0 1 0-2.3Z" />
            </svg>
          </a>
          </div>
        </div>
      </div>
    </footer>
  )
}
