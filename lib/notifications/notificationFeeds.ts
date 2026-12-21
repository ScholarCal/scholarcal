import { SharedPoller, browserPollerEnvironment, type PollerEnvironment } from '../polling/sharedPoller'
import type { InAppNotification } from './inApp'
import type { PendingRequest } from '../requests/pendingRequests'
import { browserNotificationRequest, NOTIFICATIONS_CHANGED, type NotificationRequest } from '../requests/invitationActions'

/**
 * Tab-wide notification poll sources (PERF-008). The alerts provider, the
 * bell(s), and the invitation inbox all subscribe here instead of running
 * their own timers, so one tab issues at most one request per feed per
 * interval and nothing while hidden. NOTIFICATIONS_CHANGED (dispatched after
 * local mutations) invalidates every active feed.
 */
export const IN_APP_POLL_MS = 15_000
/** Invitations also refresh immediately whenever the in-app feed changes. */
export const REQUESTS_POLL_MS = 30_000
export const SUGGESTIONS_POLL_MS = 60_000

let environmentFactory: () => PollerEnvironment = () => browserPollerEnvironment(NOTIFICATIONS_CHANGED)
let inAppFeed: SharedPoller<InAppNotification[]> | null = null
let suggestionFeed: SharedPoller<number> | null = null
type IdentityFeed = { identity: string; feed: SharedPoller<PendingRequest[]> }
let requestFeeds = new WeakMap<NotificationRequest, IdentityFeed>()
const allFeeds = new Set<SharedPoller<unknown>>()

function track<T>(feed: SharedPoller<T>): SharedPoller<T> {
  allFeeds.add(feed as SharedPoller<unknown>)
  return feed
}

export function inAppNotificationsFeed(): SharedPoller<InAppNotification[]> {
  inAppFeed ??= track(new SharedPoller<InAppNotification[]>({
    intervalMs: IN_APP_POLL_MS,
    env: environmentFactory(),
    load: async () => {
      const body = await browserNotificationRequest<{ notifications?: unknown }>('/api/notifications/in-app')
      return Array.isArray(body.notifications) ? body.notifications as InAppNotification[] : []
    },
    // A new notification usually accompanies a new invitation; don't wait a full requests interval.
    onChange: () => { void pendingRequestsFeed().invalidate() },
  }))
  return inAppFeed
}

/**
 * One feed per transport and signed-in identity, so web (cookie) and native
 * (bearer) callers never share data, and an account switch on a transport
 * (native reuses one `apiJson` across accounts) never serves the previous
 * account's invitations — not even when the new account's first refresh
 * fails. The previous identity's feed is reset and dropped.
 */
export function pendingRequestsFeed(
  request: NotificationRequest = browserNotificationRequest,
  identity?: string | null,
): SharedPoller<PendingRequest[]> {
  const key = identity ?? ''
  const current = requestFeeds.get(request)
  if (current && current.identity === key) return current.feed
  if (current) {
    allFeeds.delete(current.feed as SharedPoller<unknown>)
    current.feed.reset()
  }
  const feed = track(new SharedPoller<PendingRequest[]>({
    intervalMs: REQUESTS_POLL_MS,
    env: environmentFactory(),
    load: async () => (await request<{ requests?: PendingRequest[] }>('/api/requests')).requests ?? [],
  }))
  requestFeeds.set(request, { identity: key, feed })
  return feed
}

/** The bell only shows a count, so only the count is cached and compared. */
export function suggestionCountFeed(): SharedPoller<number> {
  suggestionFeed ??= track(new SharedPoller<number>({
    intervalMs: SUGGESTIONS_POLL_MS,
    env: environmentFactory(),
    load: async () => {
      const body = await browserNotificationRequest<{ suggestions?: unknown[] }>('/api/suggestions')
      return Array.isArray(body.suggestions) ? body.suggestions.length : 0
    },
  }))
  return suggestionFeed
}

/** Drop every cached snapshot, e.g. when the signed-in user changes. */
export function resetNotificationFeeds(): void {
  for (const feed of allFeeds) feed.reset()
}

/** Test seam: rebuild feeds against an injected environment. */
export function resetNotificationFeedsForTests(factory?: () => PollerEnvironment): void {
  environmentFactory = factory ?? (() => browserPollerEnvironment(NOTIFICATIONS_CHANGED))
  inAppFeed = null
  suggestionFeed = null
  requestFeeds = new WeakMap()
  allFeeds.clear()
}
