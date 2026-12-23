import React from 'react'
import Image from 'next/image'
import { cn } from '@/lib/utils'

export type BrandLogoVariant = 'mark' | 'lockup'
export type BrandLogoTone = 'color' | 'light' | 'dark' | 'mono'

export interface BrandLogoProps {
  variant?: BrandLogoVariant
  tone?: BrandLogoTone
  size?: number
  animated?: boolean
  priority?: boolean
  className?: string
  markClassName?: string
}

const MARK_BY_TONE: Record<BrandLogoTone, string> = {
  color: '/images/brand/scholarcal-agent-orbit.png',
  light: '/images/brand/scholarcal-agent-orbit-light.png',
  dark: '/images/brand/scholarcal-agent-orbit-dark.png',
  mono: '/images/brand/scholarcal-agent-orbit-mono.png',
}

/**
 * The shared ScholarCal identity. The color mark preserves the human animator's
 * assembly/fade motion with a transparent animated WebP, while reduced-motion
 * and one-color contexts use the animator's high-resolution static master.
 * Keep the wordmark as live text so it remains crisp and accessible.
 */
export function BrandLogo({
  variant = 'lockup',
  tone = 'color',
  size = 32,
  animated = true,
  priority = false,
  className,
  markClassName,
}: BrandLogoProps) {
  const markOnly = variant === 'mark'

  return (
    <span
      className={cn('inline-flex shrink-0 items-center', !markOnly && 'gap-2.5', className)}
      data-brand-logo={variant}
      data-brand-tone={tone}
    >
      <picture className="block shrink-0" style={{ width: size, height: size }}>
        {tone === 'color' && animated ? (
          <source
            srcSet="/images/brand/scholarcal-agent-orbit-animated.webp"
            type="image/webp"
            media="(prefers-reduced-motion: no-preference)"
          />
        ) : null}
        <Image
          src={MARK_BY_TONE[tone]}
          alt={markOnly ? 'ScholarCal logo' : ''}
          aria-hidden={markOnly ? undefined : true}
          width={size}
          height={size}
          priority={priority}
          unoptimized
          className={cn('shrink-0 object-contain', markClassName)}
          style={{ width: size, height: size }}
        />
      </picture>
      {markOnly ? null : (
        <span className="font-[family-name:var(--font-brand)] font-semibold tracking-[-0.025em]">
          ScholarCal
          {/* BRD-TM-001: ™, not ®, until the mark is registered. Hidden from
              screen readers so links still read as "ScholarCal". */}
          <sup aria-hidden="true" className="ml-0.5 align-super text-[0.5em] font-medium leading-none tracking-normal">
            ™
          </sup>
        </span>
      )}
    </span>
  )
}
