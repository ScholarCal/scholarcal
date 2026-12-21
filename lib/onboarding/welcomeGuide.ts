/**
 * Who is due to see the first-run intro.
 *
 * Kept as a pure predicate rather than living inside the component, so the
 * "should this person see it" rule can be tested without rendering anything.
 * That rule is the part with a real failure mode: getting it wrong either shows
 * the intro on every load, or never shows it at all.
 *
 * The intro itself lives in `./walkthrough/`.
 */

/**
 * Bump when the intro changes enough that existing users should see it again.
 *
 * This is the whole reason the version exists: `onboarding_completed_at` is set
 * for everyone who has ever signed up, so gating on it means a rewritten intro
 * reaches new users only. A version lets one release show the new intro to the
 * entire existing base, once each.
 *
 * 2 — the screen-by-screen walkthrough (calendars, permissions, assistant,
 *     meetings, contacts, notes, invite link). Shown to every user on their
 *     first load after it deploys.
 */
export const CURRENT_WELCOME_GUIDE_VERSION = 2

export type WelcomeGuideSettings = {
  welcome_guide_version?: number | null
  walkthrough_progress?: unknown
}

/** True when this person has not yet finished or skipped the current intro. */
export function shouldShowWelcomeGuide(settings: WelcomeGuideSettings | null | undefined): boolean {
  if (!settings) return false // Settings not loaded yet — don't flash the intro.
  const seen = settings.welcome_guide_version
  // A missing or non-numeric value means an older row that predates the column.
  if (typeof seen !== 'number' || Number.isNaN(seen)) return true
  return seen < CURRENT_WELCOME_GUIDE_VERSION
}

/**
 * Should the intro run on this load?
 *
 * Due by version, or mid-way through: a replay (or a first run interrupted by
 * an OAuth redirect) leaves an unfinished bookmark, and that bookmark is what
 * carries it across reloads. Replay is stored state rather than a URL flag
 * because Next keeps its own copy of the URL, so a `?replay` flag could not be
 * reliably removed and restarted the intro on every reload.
 */
export function isWalkthroughDue(settings: WelcomeGuideSettings | null | undefined): boolean {
  if (!settings) return false
  const bookmark = settings.walkthrough_progress as { current_step_id?: unknown } | null | undefined
  return shouldShowWelcomeGuide(settings) || typeof bookmark?.current_step_id === 'string'
}

/** What "Replay intro" stores: an unfinished bookmark at the first step. */
export function replayBookmark(firstStepId: string) {
  return { current_step_id: firstStepId, completed: [] as string[], skipped: [] as string[] }
}
