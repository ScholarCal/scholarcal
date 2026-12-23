'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { useSceneSpeed } from './HomeAppearance'

interface CTACopy {
  heading: string
  description?: string
}

interface CTASectionProps extends CTACopy {
  /** A second message that takes turns with the first in the same card (SEO-010). */
  alternate?: CTACopy
  cta: { label: string; href: string }
  /**
   * The business route, shown beside the individual one. Defaults on rather than
   * being opt-in per page: it was previously passed page by page and
   * /integrations simply never got it, so a company reading that page had no
   * obvious way through. Pass `null` to deliberately suppress it.
   */
  secondaryCta?: { label: string; href: string } | null
}

const DEFAULT_SECONDARY_CTA = { label: 'For business', href: '/enterprise' }

export function CTASection({
  heading,
  description,
  alternate,
  cta,
  secondaryCta = DEFAULT_SECONDARY_CTA,
}: CTASectionProps) {
  const paused = useSceneSpeed() === 0
  const messages: CTACopy[] = alternate ? [{ heading, description }, alternate] : [{ heading, description }]

  return (
    <section className="border-t border-[#C89B3C]/15 py-16">
      <div className="container px-4 md:px-6">
        <div className="marketing-cta-panel marketing-cta-panel-gold relative mx-auto flex max-w-5xl flex-col items-center overflow-hidden rounded-[2rem] px-6 py-14 text-center sm:px-12">
          <div className="marketing-cta-glow marketing-cta-glow-gold" aria-hidden="true" />
          {/* Both messages share one grid cell, so the buttons never move as they alternate. */}
          <div className="relative grid items-center justify-items-center" data-paused={paused}>
            {messages.map((message) => (
              <div
                key={message.heading}
                className={`col-start-1 row-start-1 flex flex-col items-center ${alternate ? 'marketing-cta-message' : ''}`}
              >
                <h2 className="text-2xl font-bold tracking-[-0.035em] sm:text-4xl">{message.heading}</h2>
                {message.description && (
                  <p className="mt-4 max-w-xl text-muted-foreground">{message.description}</p>
                )}
              </div>
            ))}
          </div>
          <div className="relative mt-8 flex flex-col items-center gap-3 sm:flex-row">
            <Button asChild size="lg" className="marketing-gold-button">
              <Link href={cta.href}>{cta.label}</Link>
            </Button>
            {secondaryCta && (
              <Button asChild size="lg" variant="outline" className="marketing-secondary-button">
                <Link href={secondaryCta.href}>{secondaryCta.label}</Link>
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
