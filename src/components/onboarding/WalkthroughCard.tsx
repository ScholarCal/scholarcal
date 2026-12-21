'use client'

import type { ReactNode } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** What every intro screen can do to move the intro along. */
export type WalkthroughNav = {
  index: number
  total: number
  canGoBack: boolean
  isLast: boolean
  complete: () => void
  skip: () => void
  back: () => void
  skipAll: () => void
}

export type ScreenStepProps = {
  nav: WalkthroughNav
  /** Schedule screen only: hide the intro and open the upload panel instead. */
  onUploadInstead?: () => void
}

/**
 * The frame shared by every screen step: progress, title, body, and buttons
 * that each mean one thing:
 *
 * - the primary button moves on having done the step, so on a step that asks for
 *   something it stays disabled until that is done;
 * - Skip (only on those steps) moves on without doing it;
 * - Exit intro leaves the whole intro, and is always there, because an intro
 *   that traps someone is worse than no intro.
 */
export function WalkthroughCard({
  nav,
  icon,
  title,
  subtitle,
  children,
  primaryLabel = 'Continue',
  onPrimary,
  primaryDisabled = false,
  primaryBusy = false,
  skippable = false,
}: {
  nav: WalkthroughNav
  icon?: ReactNode
  title: string
  subtitle?: ReactNode
  children?: ReactNode
  primaryLabel?: string
  /** Defaults to completing the step. */
  onPrimary?: () => void
  primaryDisabled?: boolean
  primaryBusy?: boolean
  /** The step asks for an action, so offer moving on without it. */
  skippable?: boolean
}) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="walkthrough-title"
    >
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border bg-background p-5 shadow-2xl sm:rounded-xl sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Welcome to ScholarCal
          </span>
          <span className="ml-auto text-xs text-muted-foreground">
            Step {nav.index + 1} of {nav.total}
          </span>
        </div>

        <div className="mb-5 flex items-center gap-1" aria-hidden>
          {Array.from({ length: nav.total }, (_, index) => (
            <div
              key={index}
              className={cn('h-1 flex-1 rounded-full transition-colors', index <= nav.index ? 'bg-primary' : 'bg-muted')}
            />
          ))}
        </div>

        <div className="flex items-start gap-3">
          {icon ? (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              {icon}
            </div>
          ) : null}
          <div className="min-w-0">
            <h2 id="walkthrough-title" className="text-lg font-semibold leading-tight">{title}</h2>
            {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
          </div>
        </div>

        {children ? <div className="mt-5">{children}</div> : null}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={nav.skipAll}>
            Exit intro
          </Button>
          <div className="ml-auto flex gap-2">
            {nav.canGoBack && (
              <Button variant="outline" size="sm" onClick={nav.back}>
                Back
              </Button>
            )}
            {skippable && (
              <Button variant="outline" size="sm" onClick={nav.skip}>
                Skip
              </Button>
            )}
            <Button size="sm" disabled={primaryDisabled || primaryBusy} onClick={onPrimary ?? nav.complete}>
              {primaryBusy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {primaryLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
