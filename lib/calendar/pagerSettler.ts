import { settledPageOffset } from './periodPaging'

export type SettleOutcome = { kind: 'shift'; delta: -1 | 1 } | { kind: 'snap-back' } | { kind: 'rest' }

/**
 * Decides what a horizontal pager does once scrolling stops.
 *
 * Scroll events arrive in bursts; the decision waits for a short quiet period,
 * then reads where the strip came to rest. Timers are injected so the logic is
 * tested without a browser, which is also the only place it could otherwise
 * be exercised (hidden tabs deliver no scroll events at all).
 */
export class PagerSettler {
  private timer: ReturnType<typeof setTimeout> | undefined

  /**
   * The timer functions are wrapped, not stored bare: browsers throw "Illegal
   * invocation" when `setTimeout` is called as a method of anything but the
   * global object, so `this.schedule(...)` on a stored reference threw on every
   * scroll and no swipe ever advanced. Node does not care, which is why only a
   * browser caught it.
   */
  constructor(
    private readonly onSettle: (outcome: SettleOutcome) => void,
    private readonly quietMs = 140,
    private readonly schedule: (callback: () => void, ms: number) => ReturnType<typeof setTimeout> =
      (callback, ms) => setTimeout(callback, ms),
    private readonly cancel: (handle: ReturnType<typeof setTimeout>) => void =
      (handle) => clearTimeout(handle),
  ) {}

  /** Call on every scroll event with the strip's current position. */
  scrolled(read: () => { scrollLeft: number; pageWidth: number }): void {
    if (this.timer !== undefined) this.cancel(this.timer)
    this.timer = this.schedule(() => {
      this.timer = undefined
      const { scrollLeft, pageWidth } = read()
      const offset = settledPageOffset(scrollLeft, pageWidth)
      if (offset !== 0) this.onSettle({ kind: 'shift', delta: offset })
      else if (Math.abs(scrollLeft - pageWidth) > 1) this.onSettle({ kind: 'snap-back' })
      else this.onSettle({ kind: 'rest' })
    }, this.quietMs)
  }

  dispose(): void {
    if (this.timer !== undefined) this.cancel(this.timer)
    this.timer = undefined
  }
}
