/**
 * The Getting started checklist (ONB-009): everything the old 18-step intro
 * asked for that the 4-screen intro no longer does, as optional items that
 * tick themselves off from data the app already stores. Pure, so what counts
 * as "done" is tested without rendering.
 */

import type { PersistedWalkthroughProgress } from './walkthrough/WalkthroughProgress'
import { GETTING_STARTED_CHANGED_EVENT, SCHEDULE_IMPORTED_EVENT } from './walkthrough/events'
import { isWalkthroughDue, replayBookmark } from './welcomeGuide'

export type GettingStartedItemId =
  | 'upload-schedule'
  | 'agent-schedule'
  | 'connect-canvas'
  | 'birthday'
  | 'notifications'
  | 'feed-url'
  | 'invite-friends'

export type GettingStartedItem = { id: GettingStartedItemId; label: string; done: boolean }

/** Marker stored in walkthrough_progress.completed when the dashboard card is dismissed. */
export const CHECKLIST_DISMISSED_MARK = 'getting-started-dismissed'
/** Marker stored when the person copies or shares their invite link from the checklist. */
export const INVITE_SHARED_MARK = 'invite-friends'
/** The old intro stored this id once a schedule upload imported. Read only. */
export const SCHEDULE_UPLOADED_MARK = 'upload-schedule'

export type GettingStartedData = {
  /** `/api/integrations/status` connections. */
  connections: ReadonlyArray<{ provider: string; status: string }>
  /** `/api/calendar/subscriptions` rows (Canvas can be connected as an iCal feed). */
  subscriptions: ReadonlyArray<{ name: string | null; feed_url: string }>
  /** Number of schedule files stored by `/api/schedules/upload`. */
  scheduleUploads: number
  settings: {
    birthday?: string | null
    feed_token?: string | null
    walkthrough_progress?: unknown
  } | null
  /** Browser push: null when this browser has no Notifications API (item left out). */
  notifications: { granted: boolean } | null
}

/** Same rule as the Canvas card in Settings → Integrations (`ICS_FEED_PROVIDERS`). */
export function isCanvasFeed(sub: { name: string | null; feed_url: string }): boolean {
  return sub.name === 'Canvas' || sub.feed_url.includes('instructure.com') || sub.feed_url.includes('canvas')
}

function completedIds(progress: unknown): string[] {
  if (!progress || typeof progress !== 'object') return []
  const completed = (progress as { completed?: unknown }).completed
  return Array.isArray(completed) ? completed.filter((id): id is string => typeof id === 'string') : []
}

export function deriveGettingStarted(data: GettingStartedData): GettingStartedItem[] {
  const marks = completedIds(data.settings?.walkthrough_progress)
  const active = (provider: string) => data.connections.some((c) => c.provider === provider && c.status === 'active')
  const items: GettingStartedItem[] = [
    {
      id: 'upload-schedule',
      label: 'Upload a schedule (photo or PDF)',
      done: data.scheduleUploads > 0 || marks.includes(SCHEDULE_UPLOADED_MARK) || marks.includes('agent-schedule'),
    },
    {
      id: 'agent-schedule',
      label: 'Give your schedule to your agent',
      done: marks.includes('agent-schedule'),
    },
    {
      id: 'connect-canvas',
      label: 'Connect Canvas',
      done: active('canvas') || data.subscriptions.some(isCanvasFeed),
    },
    {
      id: 'birthday',
      label: 'Add your birthday',
      done: typeof data.settings?.birthday === 'string' && data.settings.birthday.length > 0,
    },
  ]
  if (data.notifications) {
    items.push({ id: 'notifications', label: 'Turn on reminders', done: data.notifications.granted })
  }
  items.push(
    {
      id: 'feed-url',
      label: 'Add ScholarCal to Apple or Google Calendar',
      done: typeof data.settings?.feed_token === 'string' && data.settings.feed_token.length > 0,
    },
    { id: 'invite-friends', label: 'Invite friends', done: marks.includes(INVITE_SHARED_MARK) },
  )
  return items
}

export function isChecklistDismissed(progress: unknown): boolean {
  return completedIds(progress).includes(CHECKLIST_DISMISSED_MARK)
}

/**
 * Should the compact dashboard card show? Only once the intro is out of the
 * way, while something is left, and until the person dismisses it.
 */
export function shouldShowChecklistCard(items: readonly GettingStartedItem[], progress: unknown, introActive: boolean): boolean {
  if (introActive) return false
  if (isChecklistDismissed(progress)) return false
  return items.some((item) => !item.done)
}

/**
 * Add a marker to stored progress without moving the intro's bookmark. Keeps
 * the stored shape valid (`completed` is capped at 50 by the settings schema).
 */
export function withProgressMark(progress: unknown, mark: string): PersistedWalkthroughProgress {
  const record = progress && typeof progress === 'object' ? (progress as Record<string, unknown>) : {}
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
  const completed = strings(record.completed)
  const skipped = strings(record.skipped).filter((id) => id !== mark)
  const next = completed.includes(mark) ? completed : [...completed, mark]
  return {
    current_step_id: typeof record.current_step_id === 'string' ? record.current_step_id : null,
    completed: next.slice(-50),
    skipped: skipped.slice(-50),
  }
}

/**
 * Checklist marks a replay keeps. Not the upload mark: the old intro's
 * `upload-schedule` id resumes as the schedule screen being done, which would
 * skip that screen on a replay; the upload item ticks from the stored files.
 */
export const CHECKLIST_MARKS: readonly string[] = [CHECKLIST_DISMISSED_MARK, INVITE_SHARED_MARK, 'agent-schedule']

/**
 * Window events after which the checklist re-reads its data. The sidebar's
 * schedule upload only fires SCHEDULE_IMPORTED_EVENT, so without it the
 * dashboard card kept "Upload a schedule" unticked until a page reload.
 */
export const CHECKLIST_RELOAD_EVENTS: readonly string[] = [GETTING_STARTED_CHANGED_EVENT, SCHEDULE_IMPORTED_EVENT]

/**
 * "Take the feature tour" can only start once the intro is out of the way
 * (the app shell ignores the request while the intro runs), so the button is
 * hidden until then rather than doing nothing when pressed.
 */
export function canStartFeatureTour(settings: { welcome_guide_version?: number | null; walkthrough_progress?: unknown } | null): boolean {
  if (!settings) return false
  return !isWalkthroughDue(settings)
}

/**
 * What "Replay intro" stores: an unfinished bookmark at the first screen
 * (see `replayBookmark`), keeping the checklist's own marks so a replay does
 * not un-tick "Invite friends" or bring back a dismissed card.
 */
export function replayKeepingMarks(progress: unknown, firstStepId: string): PersistedWalkthroughProgress {
  const kept = completedIds(progress).filter((id) => CHECKLIST_MARKS.includes(id))
  return { ...replayBookmark(firstStepId), completed: kept }
}

/** Keep the request in the shared shell until both route and sidebar are ready. */
export function scheduleUploadAction(pathname: string, pending: boolean, sidebarReady: boolean) {
  if (!pending) return null
  if (pathname !== '/dashboard') return 'navigate'
  return sidebarReady ? 'focus-upload' : 'open-sidebar'
}
