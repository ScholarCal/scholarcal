/**
 * The app's first-run intro, as data.
 *
 * The app had no onboarding at all — the web walkthrough is gated to
 * non-native — and that single gap is why push has never worked for anyone.
 * The only way to enable notifications was a button in Settings, which lives
 * behind More, and nothing ever asked. Every one of the 35 accounts in
 * production has `notify_push = false` and no registered device.
 *
 * Order, skippability and what counts as "done" live here rather than in the
 * component, so they can be checked without rendering anything.
 */

export type OnboardingStepId =
  | 'reminders'
  | 'calendar'
  | 'canvas'
  | 'meetings'
  | 'notes'
  | 'contacts'
  | 'feed'
  | 'invite'

export type OnboardingStep = {
  id: OnboardingStepId
  /** Card heading. */
  title: string
  /** One or two sentences under it. */
  body: string
  /** The affirmative button. Absent when the step is purely informational. */
  action?: string
  /**
   * Whether the step asks the operating system for something.
   *
   * These cannot be re-asked: iOS shows a permission prompt once per install,
   * so a step that is skipped here is not simply postponed. The UI says so
   * rather than letting someone skip a decision they cannot revisit from the
   * same place.
   */
  asksPermission?: boolean
}

/** Bumped when the intro changes enough that returning users should see it again. */
export const CURRENT_MOBILE_ONBOARDING_VERSION = 1

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    id: 'reminders',
    title: 'Never miss anything',
    body: 'ScholarCal reminds you before classes, deadlines and meetings. Turn on notifications and we will nudge you 15 minutes ahead — you can change that any time in Settings.',
    action: 'Turn on reminders',
    asksPermission: true,
  },
  {
    id: 'calendar',
    title: 'Bring your calendar with you',
    body: 'Connect Google or Outlook and everything you already have shows up here, alongside anything you add.',
    action: 'Connect a calendar',
  },
  {
    id: 'canvas',
    title: 'Your classes and due dates',
    body: 'Tell us where you study and we will open your school’s Canvas calendar. Scroll to the bottom, tap Calendar Feed, and copy the link — then paste it below and every assignment lands in ScholarCal.',
    action: 'Open my Canvas calendar',
  },
  {
    id: 'meetings',
    title: 'Record and remember',
    body: 'Record a lecture or a meeting and ScholarCal writes the transcript, the summary and the action items while you listen.',
  },
  {
    id: 'notes',
    title: 'Notes that do maths',
    body: 'Write notes with real equations — a LaTeX editor is built in, so formulas look the way they do in your textbook.',
  },
  {
    id: 'contacts',
    title: 'Connect with friends',
    body: 'Show a friend your code and your ScholarCal agents can arrange meetings between you — without either of you sharing a calendar, and without ScholarCal reading your contacts.',
  },
  {
    id: 'feed',
    title: 'See ScholarCal in Apple Calendar',
    body: 'Subscribe to your ScholarCal feed and everything here appears in Apple Calendar on all your devices.',
    action: 'Copy my link',
  },
  {
    id: 'invite',
    title: 'Bring someone with you',
    body: 'ScholarCal is better when the people you study with are on it too.',
    action: 'Share ScholarCal',
  },
]

/** True when this account has not finished the current intro. */
export function shouldShowOnboarding(
  settings: { mobile_onboarding_version?: number | null } | null | undefined,
): boolean {
  // No settings yet means they are still loading; showing the intro on that
  // would flash it at someone who has already finished it.
  if (!settings) return false
  const seen = settings.mobile_onboarding_version
  // A missing or non-numeric value is a row predating the column, which has
  // certainly not seen the intro.
  if (typeof seen !== 'number' || Number.isNaN(seen)) return true
  return seen < CURRENT_MOBILE_ONBOARDING_VERSION
}

/**
 * ONB-011: the calendar card's confirmation once Google or Outlook is
 * connected, or null while neither is. Before this the card never re-checked
 * after the OAuth sheet closed, so a person who had just connected still saw
 * only "Skip".
 */
export function connectedCalendarNote(
  connections: ReadonlyArray<{ provider: string; status: string }> | null | undefined,
): string | null {
  const active = (provider: string) => (connections ?? []).some((c) => c.provider === provider && c.status === 'active')
  const names = [active('google') ? 'Google' : null, active('microsoft') ? 'Outlook' : null].filter(Boolean)
  if (names.length === 0) return null
  return `${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} connected. Your events will appear on the calendar.`
}

/**
 * ONB-011: the result carried by a native OAuth return link
 * (`scholarcal://oauth/<provider>?status=connected|error`), or null for any
 * other link.
 */
export function oauthReturnStatus(url: string): 'connected' | 'error' | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'scholarcal:' || parsed.host !== 'oauth') return null
  const status = parsed.searchParams.get('status')
  return status === 'connected' || status === 'error' ? status : null
}

/**
 * Whether the card shows its primary button. The calendar step's provider
 * buttons are its action, so it gets the primary button only as "Next" once
 * a calendar is connected (ONB-011); every other step with an action shows it.
 */
export function showsPrimaryButton(step: Pick<OnboardingStep, 'id' | 'action'>, actionDone: boolean): boolean {
  if (!step.action) return false
  return step.id !== 'calendar' || actionDone
}

/** The step after this one, or null at the end. */
export function nextStep(current: OnboardingStepId): OnboardingStepId | null {
  const index = ONBOARDING_STEPS.findIndex((step) => step.id === current)
  if (index < 0 || index >= ONBOARDING_STEPS.length - 1) return null
  return ONBOARDING_STEPS[index + 1].id
}

/** One-based position, for "3 of 8". */
export function stepPosition(current: OnboardingStepId): { index: number; total: number } {
  const index = ONBOARDING_STEPS.findIndex((step) => step.id === current)
  return { index: index < 0 ? 1 : index + 1, total: ONBOARDING_STEPS.length }
}
