import { DISCORD_INVITE_URL } from '@/lib/brand/community'
import Link from 'next/link'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import { StreamingText, type HeroCopy } from '@/components/marketing/StreamingText'
import { cn } from '@/lib/utils'
import {
  HERO_CONTAINER_CLASSES,
  HERO_VISUAL_CTA_BUTTON_CLASSES,
  HERO_VISUAL_CTA_CLASSES,
} from '@/lib/marketing/heroLayout'

interface HeroProps extends HeroCopy {
  showDiscord?: boolean
  alternate?: HeroCopy
  primaryCTA: { label: string; href: string }
  secondaryCTA?: { label: string; href: string }
  /**
   * A third action on its own row beneath the button pair, for a related
   * route. Kept off the main row so it does not compete with the primary
   * action, but still visible without scrolling.
   */
  tertiaryCTA?: { label: string; href: string }
  /** A first-screen text link under the subtitle for visitors who already run an agent (SEO-005). */
  agentLink?: { label: string; href: string }
  primaryTone?: 'brand' | 'gold'
  background?: React.ReactNode
  leftImage?: { src: string; alt: string }
  /** Custom figure in the robot spot (takes precedence over leftImage). */
  leftSlot?: React.ReactNode
  rightSlot?: React.ReactNode
}

export function Hero({
  title,
  subtitle,
  showDiscord,
  alternate,
  primaryCTA,
  secondaryCTA,
  tertiaryCTA,
  agentLink,
  primaryTone = 'brand',
  background,
  leftImage,
  leftSlot,
  rightSlot,
}: HeroProps) {
  const hasVisuals = leftSlot || leftImage || rightSlot
  const primaryButtonClass =
    primaryTone === 'gold' ? 'marketing-gold-button' : 'marketing-primary-button'

  return (
    <section className="marketing-hero relative z-0 overflow-hidden py-20 sm:py-28">
      {background ?? (
        <div className="absolute inset-0 z-0 bg-[radial-gradient(45%_40%_at_50%_60%,hsl(var(--primary)/0.12),transparent)]" />
      )}

      <div className={HERO_CONTAINER_CLASSES}>
        {hasVisuals ? (
          <div className="flex flex-col lg:flex-row lg:items-center lg:gap-8">
            {/* Text — left side with some breathing room */}
            <div className="flex-1 lg:max-w-lg lg:pl-8 xl:pl-16">
              <StreamingText
                title={title}
                subtitle={subtitle}
                alternate={alternate}
                titleClassName="marketing-hero-title text-4xl font-bold tracking-[-0.045em] sm:text-5xl lg:text-6xl"
                subtitleClassName="mt-5 max-w-xl text-lg text-foreground"
              />
              {agentLink && (
                <p className="mt-4">
                  <Link
                    href={agentLink.href}
                    className="text-base font-semibold text-blue-700 underline-offset-4 hover:underline dark:text-blue-300"
                  >
                    {agentLink.label} →
                  </Link>
                </p>
              )}
              <div className={HERO_VISUAL_CTA_CLASSES}>
                <Button
                  asChild
                  size="lg"
                  className={cn(HERO_VISUAL_CTA_BUTTON_CLASSES, primaryButtonClass)}
                >
                  <Link href={primaryCTA.href}>{primaryCTA.label}</Link>
                </Button>
                {secondaryCTA && (
                  <Button
                    asChild
                    variant="outline"
                    size="lg"
                    className={cn(HERO_VISUAL_CTA_BUTTON_CLASSES, 'marketing-secondary-button')}
                  >
                    <Link href={secondaryCTA.href}>{secondaryCTA.label}</Link>
                  </Button>
                )}
                {showDiscord && (
                  <Button asChild variant="outline" size="lg" className={cn(HERO_VISUAL_CTA_BUTTON_CLASSES, 'marketing-secondary-button')}>
                    <a href={DISCORD_INVITE_URL} target="_blank" rel="noopener noreferrer">
                      Join the Discord
                    </a>
                  </Button>
                )}
              </div>
              {tertiaryCTA && (
                <div className="mt-4">
                  <Link
                    href={tertiaryCTA.href}
                    className="text-sm font-medium text-[#C89B3C] underline-offset-4 hover:underline"
                  >
                    {tertiaryCTA.label} →
                  </Link>
                </div>
              )}
            </div>

            {/* Calendar + Robot — right side, robot at page edge */}
            <div className="mt-12 lg:mt-0 flex items-end justify-end flex-1 -mr-4 sm:-mr-6 lg:-mr-8">
              {/* 3D Calendar */}
              {rightSlot && (
                <div className="relative h-[280px] sm:h-[340px] lg:h-[400px] w-[280px] sm:w-[340px] lg:w-[400px] flex-shrink-0 z-20">
                  {rightSlot}
                </div>
              )}

              {/* Robot — flush to right edge */}
              {leftSlot ? (
                <div className="relative flex-shrink-0 w-44 sm:w-56 lg:w-72 -ml-6 lg:-ml-10 z-10">
                  {leftSlot}
                </div>
              ) : leftImage && (
                <div className="relative flex-shrink-0 w-40 sm:w-52 lg:w-64 -ml-6 lg:-ml-10 z-10">
                  <Image
                    src={leftImage.src}
                    alt={leftImage.alt}
                    width={320}
                    height={440}
                    className="relative drop-shadow-2xl"
                    priority
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            <StreamingText
              title={title}
              subtitle={subtitle}
              alternate={alternate}
              titleClassName="marketing-hero-title max-w-3xl text-4xl font-bold tracking-[-0.045em] sm:text-5xl lg:text-6xl"
              subtitleClassName="mt-6 max-w-2xl text-lg text-muted-foreground"
            />
            {agentLink && (
              <p className="mt-4">
                <Link href={agentLink.href} className="text-base font-semibold text-blue-700 underline-offset-4 hover:underline dark:text-blue-300">
                  {agentLink.label} →
                </Link>
              </p>
            )}
            <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
              <Button asChild size="lg" className={primaryButtonClass}>
                <Link href={primaryCTA.href}>{primaryCTA.label}</Link>
              </Button>
              {secondaryCTA && (
                <Button asChild variant="outline" size="lg" className="marketing-secondary-button">
                  <Link href={secondaryCTA.href}>{secondaryCTA.label}</Link>
                </Button>
              )}
            </div>
            {tertiaryCTA && (
              <div className="mt-4">
                <Link
                  href={tertiaryCTA.href}
                  className="text-sm font-medium text-[#C89B3C] underline-offset-4 hover:underline"
                >
                  {tertiaryCTA.label} →
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
