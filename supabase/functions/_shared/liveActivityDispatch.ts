/**
 * NTF-017: reminders-dispatch's Live Activity steps, written against injected
 * deps (Supabase-like client, APNs sender) so vitest covers them. Every step is
 * best effort: a failure here never changes a reminder job's outcome.
 */
import {
  calendarSelected,
  companionCalendarKey,
  liveActivityDedupeKey,
  liveActivityEndPayload,
  liveActivityEventFrom,
  liveActivityStartPayload,
  liveActivityUpdatePayload,
  type LiveActivityEvent,
} from './liveActivity.ts'
import { eventEmoji, withEventEmoji } from './pushPresentation.ts'

export type LiveActivitySend = (token: string, payload: unknown, expiresAt?: number) => Promise<{ ok: boolean; retireToken?: boolean }>

type Db = { from: (table: string) => any }

type ReminderRow = { user_id: string; title: string; body: string; payload: Record<string, unknown> | null }

/** Banner setting and hidden calendars, read apart from the main settings query so a missing column never breaks dispatch. */
export async function liveActivityPrefs(db: Db, userId: string): Promise<{ enabled: boolean; hidden: string[] | null; failed?: boolean }> {
  try {
    const { data, error } = await db.from('user_settings')
      .select('live_activity_countdown,companion_hidden_calendar_ids').eq('user_id', userId).maybeSingle()
    // A failed read is not an opt-out: callers that can retry later (pending starts) keep their work.
    if (error) return { enabled: false, hidden: null, failed: true }
    if (!data) return { enabled: true, hidden: null }
    const hidden = Array.isArray(data.companion_hidden_calendar_ids) && data.companion_hidden_calendar_ids.length ? data.companion_hidden_calendar_ids : null
    return { enabled: data.live_activity_countdown !== false, hidden }
  } catch {
    return { enabled: false, hidden: null, failed: true }
  }
}

async function eventCalendarKey(db: Db, userId: string, eventId: string): Promise<string> {
  const [own, external] = await Promise.all([
    db.from('user_events').select('id,shared_calendar_id').eq('user_id', userId).eq('id', eventId).maybeSingle(),
    db.from('external_events').select('id,provider,external_calendar_id').eq('user_id', userId).eq('id', eventId).maybeSingle(),
  ])
  return companionCalendarKey(external?.data ?? own?.data ?? {})
}

async function retire(db: Db, userId: string, token: string) {
  try { await db.from('live_activity_tokens').update({ enabled: false }).eq('user_id', userId).eq('token', token) } catch { /* best effort */ }
}

/**
 * When an event reminder's push goes out, start the countdown banner on every
 * device that registered a push-to-start token: once per event start (two
 * imports of the same class share one), and only for calendars the user did
 * not untick for the companion.
 */
export async function startLiveActivity(db: Db, send: LiveActivitySend, row: ReminderRow, now: number, target?: { token: string; notice: string }): Promise<'started' | 'pending' | 'skipped' | 'duplicate' | 'no_tokens' | 'failed'> {
  const prefs = await liveActivityPrefs(db, row.user_id)
  const event = liveActivityEventFrom(row.payload, now, prefs.enabled)
  if (!event) return 'skipped'
  if (prefs.hidden && !calendarSelected(await eventCalendarKey(db, row.user_id, event.eventId), prefs.hidden)) return 'skipped'
  const { data: tokens } = target ? { data: [target] } : await db.from('live_activity_tokens').select('token')
    .eq('user_id', row.user_id).eq('kind', 'push_to_start').eq('enabled', true).limit(10)
  if (!tokens?.length) return 'no_tokens'
  const title = withEventEmoji(event.title, eventEmoji({ title: event.title }))
  const { data: inserted, error } = await db.from('live_activity_sessions').upsert({
    user_id: row.user_id, event_id: event.eventId, title, dedupe_key: liveActivityDedupeKey(event.title, event.starts),
    ...(target ? { start_notice: target.notice } : {}),
    starts_at: new Date(event.starts).toISOString(), start_body: row.body, start_state: bannerState(title, event.starts),
  }, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id')
  if (error) return 'skipped'
  if (!inserted?.length) {
    if (!target) return 'duplicate'
    // Other phones share the session for reconciliation. A later reminder
    // must not create another activity for the same event.
    const { data } = await db.from('live_activity_sessions').select('start_notice')
      .eq('user_id', row.user_id).eq('dedupe_key', liveActivityDedupeKey(event.title, event.starts)).maybeSingle()
    if (data?.start_notice !== target.notice) return 'duplicate'
  }
  const banner: LiveActivityEvent = { ...event, title }
  const payload = liveActivityStartPayload(banner, { title, body: row.body }, now)
  // The caller owns fallback for this phone. Never enqueue a start retry
  // behind an alert, or delete a session shared with another phone.
  if (target) {
    const result = await send(target.token, payload, event.starts)
    if (result.ok) return 'started'
    if (result.retireToken) await retire(db, row.user_id, target.token)
    return 'failed'
  }
  let delivered = false
  const pending: string[] = []
  for (const { token } of tokens) {
    const result = await send(token, payload, event.starts)
    if (result.ok) delivered = true
    else if (result.retireToken) await retire(db, row.user_id, token)
    else pending.push(token)
  }
  // Devices whose start failed transiently are retried by reconcileLiveActivities
  // until the event starts; devices that got it are never sent a second start.
  if (pending.length) await db.from('live_activity_sessions').update({ start_pending_tokens: pending }).eq('id', inserted[0].id)
  if (delivered) return 'started'
  if (pending.length) return 'pending'
  // Every token was dead: drop the reservation so a duplicate import's reminder can still start it.
  await db.from('live_activity_sessions').delete().eq('id', inserted[0].id)
  return 'failed'
}

export function countdownStarter(db: Db, send: LiveActivitySend, row: ReminderRow, now: number, notice: string) {
  if (row.payload?.kind !== 'event_reminder') return undefined
  return async (token: string) => ({
    ok: await startLiveActivity(db, send, row, now, { token, notice }) === 'started',
  })
}

/** What a banner shows: its start and title. Devices whose last known state differs get an update. */
export function bannerState(title: string, starts: number): string {
  return new Date(starts).toISOString() + '|' + title
}

/** How long one dispatch run holds a session's pending-start retry (an expired lease is taken over). */
export const LIVE_ACTIVITY_START_LEASE_MS = 2 * 60_000

/**
 * Re-sends the start to devices whose first start push failed transiently;
 * returns the ones still failing. The banner setting and calendar selection
 * are read again first, so a banner turned off (or a calendar unticked) since
 * the reminder is never started late. A failed token lookup keeps every
 * pending device for the next run.
 */
async function retryPendingStarts(db: Db, send: LiveActivitySend, session: { user_id: string; start_pending_tokens?: string[] | null; start_body?: string | null },
  banner: LiveActivityEvent, now: number): Promise<{ pending: string[]; delivered: boolean }> {
  const wanted = new Set(session.start_pending_tokens ?? [])
  const prefs = await liveActivityPrefs(db, session.user_id)
  // Settings unreadable right now: try again next run rather than drop the devices.
  if (prefs.failed) return { pending: [...wanted], delivered: false }
  if (!prefs.enabled) return { pending: [], delivered: false }
  if (prefs.hidden && !calendarSelected(await eventCalendarKey(db, session.user_id, banner.eventId), prefs.hidden)) return { pending: [], delivered: false }
  const { data: tokens, error } = await db.from('live_activity_tokens').select('token')
    .eq('user_id', session.user_id).eq('kind', 'push_to_start').eq('enabled', true).limit(10)
  if (error) return { pending: [...wanted], delivered: false }
  const payload = liveActivityStartPayload(banner, { title: banner.title, body: session.start_body || banner.title }, now)
  const pending: string[] = []
  let delivered = false
  for (const { token } of (tokens ?? []).filter((t: { token: string }) => wanted.has(t.token))) {
    const result = await send(token, payload, banner.starts)
    if (result.ok) delivered = true
    else if (result.retireToken) await retire(db, session.user_id, token)
    else pending.push(token)
  }
  return { pending, delivered }
}

/** Gives up on an end push this long after the start (the start push's stale date already dimmed the banner). */
export const LIVE_ACTIVITY_END_RETRY_MS = 15 * 60_000

type CurrentEvent = { starts: number; title: string } | null

/** The event as it is now: null when it was deleted or cancelled. */
async function currentEvent(db: Db, userId: string, eventId: string): Promise<CurrentEvent | undefined> {
  try {
    const [own, external] = await Promise.all([
      db.from('user_events').select('id,title,start_time,status').eq('user_id', userId).eq('id', eventId).maybeSingle(),
      db.from('external_events').select('id,title,start_time,status').eq('user_id', userId).eq('id', eventId).maybeSingle(),
    ])
    const row = own?.data ?? external?.data
    // A failed lookup is not a deletion: keep the banner as recorded.
    if (!row && (own?.error || external?.error)) return undefined
    if (!row || ['cancelled', 'canceled', 'deleted'].includes(String(row.status ?? '').toLowerCase())) return null
    const starts = Date.parse(row.start_time)
    return Number.isFinite(starts) ? { starts, title: typeof row.title === 'string' ? row.title : '' } : undefined
  } catch {
    return undefined
  }
}

/**
 * Keeps running banners in step with their events, every dispatch run: a
 * moved or renamed event updates every device whose banner is not confirmed
 * to show it (tracked per activity token, so a phone that registers late still
 * catches up), a cancelled or deleted one ends it now, and one that has
 * started ends it. Transient APNs failures, and ends whose update token has
 * not arrived yet, are retried on the next run (an end for up to 15 minutes
 * after the start); a start that failed on some devices is retried under a
 * lease. Sessions are visited least recently checked first, so a long list
 * never starves later ones.
 */
export async function reconcileLiveActivities(db: Db, send: LiveActivitySend, now: number, limit = 100): Promise<number> {
  const { data: active, error } = await db.from('live_activity_sessions').select('id,user_id,event_id,title,starts_at,start_pending_tokens,start_body,start_state')
    .is('end_sent_at', null).order('reconciled_at', { ascending: true, nullsFirst: true }).limit(limit)
  if (error || !active?.length) return 0
  const nowIso = new Date(now).toISOString()
  let handled = 0
  for (const session of active) {
    const recorded = Date.parse(session.starts_at)
    const current = await currentEvent(db, session.user_id, session.event_id)
    // A lookup failure keeps the recorded start and title.
    const event = current === undefined ? { starts: recorded, title: '' } : current
    const title = event?.title ? withEventEmoji(event.title, eventEmoji({ title: event.title })) : session.title
    const cancelled = event === null
    const ends = cancelled || event.starts <= now
    const changed = !cancelled && (event.starts !== recorded || title !== session.title)
    // A start that failed on some devices is retried (with the event as it is
    // now) until the event starts; after that the banner would only end at once.
    // Overlapping dispatch runs must not both send it, so the retry is done
    // under a short lease claimed atomically on the session row.
    if (session.start_pending_tokens?.length) {
      if (ends || !event) {
        await db.from('live_activity_sessions').update({ start_pending_tokens: [] }).eq('id', session.id)
      } else if (current !== undefined) {
        const { data: claim, error: claimError } = await db.from('live_activity_sessions')
          .update({ start_retry_lease_until: new Date(now + LIVE_ACTIVITY_START_LEASE_MS).toISOString() })
          .eq('id', session.id).or(`start_retry_lease_until.is.null,start_retry_lease_until.lt.${nowIso}`).select('id')
        if (!claimError && claim?.length) {
          const retry = await retryPendingStarts(db, send, session, { eventId: session.event_id, title, starts: event.starts }, now)
          await db.from('live_activity_sessions').update({ start_pending_tokens: retry.pending, start_retry_lease_until: null }).eq('id', session.id)
          if (retry.delivered) handled++
        }
      }
    }
    if (!ends && event) {
      // Every device's banner is brought to the event as it is now. A device
      // whose update token has no confirmed state is assumed to show what the
      // banner started with, so a phone that registers after a reschedule
      // still gets the update another phone already received.
      const state = bannerState(title, event.starts)
      const assumed = session.start_state ?? bannerState(session.title, recorded)
      const { data: activityTokens, error: tokenError } = await db.from('live_activity_tokens').select('token,synced_state')
        .eq('user_id', session.user_id).eq('kind', 'activity').eq('event_id', session.event_id).eq('enabled', true).limit(10)
      // With the event unreadable (lookup failed) nothing is pushed: the
      // recorded state may be older than what some devices already show.
      const stale = tokenError || current === undefined ? [] : (activityTokens ?? []).filter((t: { synced_state?: string | null }) => (t.synced_state ?? assumed) !== state)
      let failed = Boolean(tokenError)
      if (stale.length) {
        const banner = { eventId: session.event_id, title, starts: event.starts }
        const payload = liveActivityUpdatePayload(banner, now)
        for (const { token } of stale) {
          const result = await send(token, payload, banner.starts)
          if (result.ok) await db.from('live_activity_tokens').update({ synced_state: state }).eq('user_id', session.user_id).eq('token', token)
          else if (result.retireToken) await retire(db, session.user_id, token)
          else failed = true
        }
        handled++
      }
      const values: Record<string, unknown> = { reconciled_at: nowIso }
      // The session follows the event (end timing, dedupe key); devices are tracked above.
      if (changed && !failed) Object.assign(values, { starts_at: new Date(event.starts).toISOString(), title, dedupe_key: liveActivityDedupeKey(event.title || title, event.starts) })
      const { error: saveError } = await db.from('live_activity_sessions').update(values).eq('id', session.id)
      // The new key can collide with a duplicate import's banner; keep the rest.
      if (saveError && values.dedupe_key) {
        delete values.dedupe_key
        await db.from('live_activity_sessions').update(values).eq('id', session.id)
      }
      continue
    }
    const { data: tokens } = await db.from('live_activity_tokens').select('token')
      .eq('user_id', session.user_id).eq('kind', 'activity').eq('event_id', session.event_id).eq('enabled', true).limit(10)
    const banner = { eventId: session.event_id, title, starts: cancelled ? now : event.starts }
    // A cancelled or deleted event's banner goes away now, not after its old start.
    const payload = liveActivityEndPayload(banner, now, cancelled ? 0 : undefined)
    let failed = false
    // An ended (or cancelled) event whose activity has not reported its update
    // token yet is kept open for the retry window, so a token that registers
    // late still gets the end push.
    if (!tokens?.length) failed = true
    for (const { token } of tokens ?? []) {
      const result = await send(token, payload)
      if (result.ok || result.retireToken) await retire(db, session.user_id, token)
      else failed = true
    }
    handled++
    // Given up after the retry window (failed sends, or no update token yet).
    if (failed && now - (cancelled ? recorded : event.starts) < LIVE_ACTIVITY_END_RETRY_MS) {
      await db.from('live_activity_sessions').update({ reconciled_at: nowIso }).eq('id', session.id)
      continue
    }
    await db.from('live_activity_sessions').update({ end_sent_at: nowIso }).eq('id', session.id)
  }
  return handled
}
