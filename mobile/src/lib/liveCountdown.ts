import { iosInstallation } from './iosInstallation'
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { CalendarEvent } from '../types'
import { createTokenRegistrar, knownNativeTokens, liveActivityTokenBody, rememberNativeToken, stopTokenRegistrations, type LiveActivityTokenBody } from './liveActivityTokens'
import { countdownFor, PINNED_COUNTDOWN_KEY, readPinnedCountdown, reconcilePinnedCountdown, type PinnedCountdown } from './pinnedCountdown'

type TokenListener = { remove(): Promise<void> }
const activity = registerPlugin<{
  setEvent(input: { id?: string; title?: string; starts?: number; assignment?: boolean; ends?: number; place?: string; keepApprovals?: boolean }): Promise<void>
  endEvent(input: { id: string; restore?: PinnedCountdown }): Promise<void>
  observeTokens(): Promise<{ supported: boolean }>
  addListener(name: 'pushToStartToken', fn: (data: { token: string }) => void): Promise<TokenListener>
  addListener(name: 'activityToken', fn: (data: { token: string; eventId: string }) => void): Promise<TokenListener>
}>('NextEvent')
const storage = () => (typeof localStorage === 'undefined' ? undefined : localStorage)
function remember(pin: PinnedCountdown | null) {
  try {
    if (pin) storage()?.setItem(PINNED_COUNTDOWN_KEY, JSON.stringify(pin))
    else storage()?.removeItem(PINNED_COUNTDOWN_KEY)
  } catch {}
}
export function clearCountdown() {
  remember(null)
  if (Capacitor.getPlatform() === 'ios') void activity.setEvent({}).catch(() => {})
}

/**
 * DEV-043: an approval request was answered (or has gone) in the app: take its
 * Live Activity off the Lock Screen and Dynamic Island now. The server also
 * ends it with a push, for when the answer came from another device.
 */
export async function endApprovalActivity(approvalId: string) {
  if (Capacitor.getPlatform() !== 'ios') return
  try { await activity.endEvent({ id: `approval-${approvalId}` }) } catch { /* Best effort. */ }
}

export function canPinCountdown(event: CalendarEvent, now = Date.now()) {
  return Capacitor.getPlatform() === 'ios' && !event.all_day &&
    !['cancelled', 'canceled'].includes(event.status ?? '') && Date.parse(event.start_time) > now
}

export async function pinCountdown(event: CalendarEvent) {
  if (!canPinCountdown(event)) throw new Error('Choose an upcoming timed event.')
  const pin = countdownFor(event)
  await activity.setEvent(pin)
  remember(pin)
}

/**
 * NTF-019: show a sample countdown on the Lock Screen and Dynamic Island so the
 * banner can be seen without waiting for a real reminder. It is not remembered
 * as a pin, so calendar refreshes leave it alone. iOS only marks an activity
 * stale at its start time; ending it takes a call, so the sample is ended a
 * minute after it reaches zero while the app is alive, and by the next preview.
 * If the app was suspended the whole time, it stays as "Scheduled" until swiped away.
 */
export const SAMPLE_COUNTDOWN_ID = 'scholarcal-sample-countdown'
export const SAMPLE_COUNTDOWN_MS = 5 * 60_000
let sampleTimer: ReturnType<typeof setTimeout> | undefined
export const canPreviewCountdown = () => Capacitor.getPlatform() === 'ios'
export async function previewCountdown(now = Date.now()) {
  if (!canPreviewCountdown()) throw new Error('The countdown banner is available on iPhone.')
  await activity.setEvent({ id: SAMPLE_COUNTDOWN_ID, title: '📚 Sample lecture', starts: now + SAMPLE_COUNTDOWN_MS, assignment: false, ends: now + SAMPLE_COUNTDOWN_MS + 50 * 60_000, place: 'Room 204' })
  clearTimeout(sampleTimer)
  sampleTimer = setTimeout(() => void endSampleCountdown(), SAMPLE_COUNTDOWN_MS + 60_000)
}
/**
 * Ends the sample by its id only. A countdown a reminder started meanwhile has
 * a different id and is left alone. Starting the sample replaced a pinned
 * countdown, so the saved pin (if still upcoming) is handed back: the native
 * side restores it only when it really ended the sample and nothing else runs.
 */
export async function endSampleCountdown(now = Date.now()) {
  clearTimeout(sampleTimer)
  const pin = readPinnedCountdown(storage())
  const restore = pin && pin.starts > now ? pin : undefined
  try { await activity.endEvent({ id: SAMPLE_COUNTDOWN_ID, ...(restore ? { restore } : {}) }) } catch { /* Best effort. */ }
}

// Keep a previously pinned system activity in sync when the calendar refreshes.
export async function syncPinnedCountdown(events: CalendarEvent[]) {
  if (Capacitor.getPlatform() !== 'ios') return
  const result = reconcilePinnedCountdown(readPinnedCountdown(storage()), events, Date.now())
  if (!result) return
  if (result.action === 'forget') return remember(null)
  // DEV-043: the pinned event ended; an agent's approval request stays up.
  if (result.action === 'end') {
    remember(null)
    void activity.setEvent({ keepApprovals: true }).catch(() => {})
    return
  }
  try {
    await activity.setEvent(result.pin)
    remember(result.pin)
  } catch { /* Retry on the next refresh. */ }
}

/** Tokens this phone registered for the signed-in account (released on sign-out). */
const registeredTokens = new Set<string>()

/**
 * NTF-017: send this iPhone's ActivityKit push-to-start token and each running
 * activity's update token to the server, so a reminder can start the countdown
 * banner and the server can end it at the event's start. iOS < 17.2 reports
 * unsupported and keeps normal reminder pushes. A failed registration is
 * retried (backoff, and when the phone comes back online). Returns a cleanup.
 */
export async function registerLiveActivityTokens(post: (path: string, body: unknown) => Promise<unknown>): Promise<() => void> {
  if (Capacitor.getPlatform() !== 'ios') return () => {}
  const registrar = createTokenRegistrar((body) => post('/api/notifications/live-activity', { ...body, ...iosInstallation() }), { onTracked: (token) => registeredTokens.add(token) })
  const accept = (body: LiveActivityTokenBody | null) => {
    if (!body) return
    rememberNativeToken(body)
    registrar.submit(body)
  }
  // Tokens the native stream already reported this run (e.g. before an account switch).
  for (const body of knownNativeTokens()) registrar.submit(body)
  const retryFailed = () => registrar.retryFailed()
  // NTF-021: iOS reports the push-to-start token only when it changes, so the
  // native side is asked for the current one again on every foreground.
  const askNative = () => { void activity.observeTokens().catch(() => { /* Older app shell: no banner tokens. */ }) }
  const onVisible = () => { if (document.visibilityState === 'visible') { retryFailed(); askNative() } }
  window.addEventListener('online', retryFailed)
  document.addEventListener('visibilitychange', onVisible)
  const listeners = await Promise.all([
    activity.addListener('pushToStartToken', ({ token }) => accept(liveActivityTokenBody('push_to_start', token))),
    activity.addListener('activityToken', ({ token, eventId }) => accept(liveActivityTokenBody('activity', token, eventId))),
  ])
  try { await activity.observeTokens() } catch { /* Older app shell: no banner tokens. */ }
  return () => {
    registrar.stop()
    window.removeEventListener('online', retryFailed)
    document.removeEventListener('visibilitychange', onVisible)
    for (const listener of listeners) void listener.remove()
  }
}

/**
 * Call BEFORE signing out (while the session still authenticates): the server
 * forgets this phone's tokens for the account, so its private countdowns stop
 * reaching the phone, and any running banner ends.
 */
export async function releaseLiveActivityTokens(remove: (path: string, body: unknown) => Promise<unknown>): Promise<void> {
  if (Capacitor.getPlatform() !== 'ios') return
  // No registration may land after the release below (it would re-enable a token).
  await stopTokenRegistrations()
  const tokens = [...registeredTokens].slice(0, 20)
  registeredTokens.clear()
  clearCountdown()
  if (!tokens.length) return
  // One quick retry: a release that never lands leaves this account's banners on the phone.
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await remove('/api/notifications/live-activity', { tokens }); return } catch { /* retry once */ }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
}
