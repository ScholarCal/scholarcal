'use client'

// Imported with the page rather than on demand: on a slow machine a lazily
// loaded chunk left seconds between the card closing and the spotlight
// appearing, which read as the intro having quit.
import { driver, type Driver, type DriveStep } from 'driver.js'
import type { SpotlightAnchor } from '@/lib/onboarding/walkthrough/WalkthroughStep'

export type SpotlightHandlers = {
  /** Next on the last anchor. */
  onFinish: () => void
  /** Back on the first anchor. */
  onBack: () => void
  /** The popover was closed without finishing. */
  onSkip: () => void
  onSkipAll: () => void
  /** e.g. "Step 3 of 14", shown in every popover. */
  progressLabel: string
  /** Text of the leave-everything button. Defaults to "Exit intro". */
  exitLabel?: string
  canGoBack: boolean
  isLastStep: boolean
  /**
   * The step completes when the person acts, so the last highlight's button
   * skips instead of claiming the step was done.
   */
  requiresAction: boolean
}

// Long enough for a panel to open, short enough not to look like a hang.
const ANCHOR_WAIT_MS = 2500
const ANCHOR_POLL_MS = 100

function findAnchor(anchor: string): HTMLElement | null {
  const element = document.querySelector<HTMLElement>(`[data-tour="${anchor}"]`)
  if (!element) return null
  const rect = element.getBoundingClientRect()
  // A zero-size box is a collapsed sidebar or a display:contents wrapper:
  // highlighting it would draw the spotlight around nothing.
  return rect.width > 0 && rect.height > 0 ? element : null
}

/** Resolve once the first anchor is on screen, or give up after a short wait. */
function waitForAnchor(anchor: string, signal: { cancelled: boolean }): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now()
    const poll = () => {
      if (signal.cancelled || findAnchor(anchor) || Date.now() - started > ANCHOR_WAIT_MS) {
        resolve()
        return
      }
      window.setTimeout(poll, ANCHOR_POLL_MS)
    }
    poll()
  })
}

const ACTIVE_CLASS = 'driver-active-element'

/**
 * driver.js leaves its active class on elements it highlighted before, so a
 * multi-highlight step ends with every visited field outlined and clickable.
 * Cleared before each move, so driver.js only ever re-adds the one it moves to.
 */
function clearStaleHighlights() {
  document.querySelectorAll(`.${ACTIVE_CLASS}`).forEach((element) => element.classList.remove(ACTIVE_CLASS))
}

/**
 * driver.js behind the intro's own vocabulary (finish, back, skip, skip all).
 *
 * The host never touches driver.js. That keeps the step flow in one reducer
 * and lets this adapter change libraries without the host noticing. One
 * controller runs one spotlight step, which may cover several anchors.
 */
export class SpotlightController {
  private driver: Driver | null = null
  private signal = { cancelled: false }
  /** Set when *we* tear the popover down, so it does not read as the user closing it. */
  private closingProgrammatically = false
  /** Removes the scroll listener that keeps the spotlight on its element. */
  private stopFollowingScroll: (() => void) | null = null

  async run(anchors: SpotlightAnchor[], handlers: SpotlightHandlers): Promise<void> {
    this.destroy()
    const signal = { cancelled: false }
    this.signal = signal

    if (anchors[0]) await waitForAnchor(anchors[0].anchor, signal)
    if (signal.cancelled) return

    const steps: DriveStep[] = anchors.map((anchor) => ({
      // A function, not a selector: resolved when the step is shown, so an
      // anchor that mounts late (or never) degrades to an unattached popover.
      element: (() => findAnchor(anchor.anchor) ?? undefined) as unknown as () => Element,
      popover: {
        title: anchor.title,
        description: anchor.description,
        side: anchor.side,
        align: 'start',
      },
    }))

    const finishWith = (callback: () => void) => {
      this.stopFollowingScroll?.()
      this.stopFollowingScroll = null
      this.closingProgrammatically = true
      this.driver?.destroy()
      this.driver = null
      this.closingProgrammatically = false
      clearStaleHighlights()
      callback()
    }

    const instance = driver({
      steps,
      animate: true,
      // No close button and no Escape: each would have to mean either "skip this
      // step" or "leave the intro", and the footer already says both plainly.
      allowClose: false,
      overlayClickBehavior: () => undefined,
      overlayColor: 'rgb(0,0,0)',
      overlayOpacity: 0.72,
      stagePadding: 6,
      stageRadius: 10,
      showButtons: ['next', 'previous'],
      popoverClass: 'scholarcal-intro-popover',
      onPopoverRender: (popover, { driver: active }) => {
        const localIndex = active.getActiveIndex() ?? 0
        popover.progress.textContent = handlers.progressLabel
        popover.progress.style.display = 'block'

        const onFirstAnchor = localIndex === 0
        const onLastAnchor = localIndex === steps.length - 1
        popover.previousButton.textContent = 'Back'
        popover.previousButton.style.display = onFirstAnchor && !handlers.canGoBack ? 'none' : ''
        popover.previousButton.disabled = false
        popover.previousButton.classList.remove('driver-popover-btn-disabled')
        popover.nextButton.textContent = !onLastAnchor
          ? 'Next'
          : handlers.requiresAction ? 'Skip' : handlers.isLastStep ? 'Finish' : 'Next'

        // Its own row under the description, so it never collides with the
        // progress text or the navigation buttons.
        popover.wrapper.querySelector('.scholarcal-intro-skip-all')?.remove()
        const exit = document.createElement('button')
        exit.type = 'button'
        exit.textContent = handlers.exitLabel ?? 'Exit intro'
        exit.className = 'scholarcal-intro-skip-all'
        exit.addEventListener('click', () => finishWith(handlers.onSkipAll))
        popover.wrapper.insertBefore(exit, popover.footer)
      },
      onNextClick: (_element, _step, { driver: active }) => {
        if (!active.isLastStep()) {
          clearStaleHighlights()
          active.moveNext()
        }
        else finishWith(handlers.requiresAction ? handlers.onSkip : handlers.onFinish)
      },
      onPrevClick: (_element, _step, { driver: active }) => {
        if (active.isFirstStep()) {
          if (handlers.canGoBack) finishWith(handlers.onBack)
        } else {
          clearStaleHighlights()
          active.movePrevious()
        }
      },
      onDestroyStarted: () => {
        if (this.closingProgrammatically) return
        // Nothing user-facing closes the popover any more; treat anything that
        // still does as moving past this step, never as leaving the intro.
        finishWith(handlers.onSkip)
      },
    })

    this.driver = instance
    instance.drive()

    // driver.js repositions on window scroll only. The sidebar and assistant
    // scroll inside their own panels, which left the highlight and popover
    // behind the element they were pointing at.
    const refresh = () => this.driver?.refresh()
    document.addEventListener('scroll', refresh, { capture: true, passive: true })
    this.stopFollowingScroll = () => document.removeEventListener('scroll', refresh, { capture: true })
  }

  destroy(): void {
    this.signal.cancelled = true
    this.stopFollowingScroll?.()
    this.stopFollowingScroll = null
    if (!this.driver) return
    this.closingProgrammatically = true
    this.driver.destroy()
    this.driver = null
    this.closingProgrammatically = false
    clearStaleHighlights()
  }
}
