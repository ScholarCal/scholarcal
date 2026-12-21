/**
 * How many modal sheets are open at once.
 *
 * The native tab bar is hidden while a sheet is up — it is a real `UITabBar`
 * drawn above the web view, so otherwise it sits on top of the sheet and
 * buries the Save button, which is exactly what it did to the new-event sheet.
 *
 * Counting rather than toggling matters because sheets nest: the equation
 * editor opens over the note editor, and a plain hide/show would bring the bar
 * back the moment the inner one closed, with the outer sheet still up.
 *
 * Kept apart from the component so the nesting rule can be tested without
 * rendering anything or reaching for the plugin.
 */
export class ModalDepth {
  private depth = 0

  /** True when this is the outermost sheet, i.e. the one that should hide the bar. */
  open(): boolean {
    this.depth += 1
    return this.depth === 1
  }

  /**
   * True when the last sheet just closed and the bar should come back.
   *
   * A release with nothing open answers false rather than going negative: React
   * can run an unmount cleanup that this counter has already accounted for, and
   * a negative depth would then swallow the next real hide.
   */
  close(): boolean {
    if (this.depth === 0) return false
    this.depth -= 1
    return this.depth === 0
  }

  get openCount(): number {
    return this.depth
  }
}

/** The app has one tab bar, so it has one counter. */
export const modalDepth = new ModalDepth()
