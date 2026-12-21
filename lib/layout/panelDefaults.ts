/**
 * How the dashboard's side panels start, before and after someone chooses.
 *
 * Kept pure so the defaults are pinned by tests: they are product decisions
 * (the calendar comes first), and a drifting default is invisible in review.
 */

/**
 * The assistant starts collapsed because it covers the calendar. Versioned key:
 * the old one was written by every open/close, so reusing it would keep the
 * panel open for everyone who ever opened it once.
 */
export const ASSISTANT_HIDDEN_KEY = 'scholarcal.chat.hidden.v2'

/** The day's-events sidebar starts shown on every desktop width. */
export const EVENTS_SIDEBAR_OPEN_KEY = 'scholarcal.eventsSidebar.open'

/** Hidden unless the person explicitly opened it. */
export function assistantStartsHidden(stored: string | null): boolean {
  return stored !== '0'
}

/** Shown unless the person explicitly hid it. */
export function eventsSidebarStartsOpen(stored: string | null): boolean {
  return stored !== '0'
}

/** Read a stored flag without throwing where storage is blocked. */
export function readStoredFlag(key: string): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStoredFlag(key: string, on: boolean): void {
  try {
    window.localStorage.setItem(key, on ? '1' : '0')
  } catch {
    // Storage blocked: the choice lasts for this page load only.
  }
}
