/**
 * Agent-requested recordings through the ScholarCal calendar companion
 * (CMP-REC-001..006).
 *
 * A paired agent (one holding the owner's scoped ScholarCal API key, e.g.
 * Warden) never records anything itself. It files a short-lived request; the
 * owner's desktop companion picks it up on its next poll and shows the
 * existing consent dialog. Only the owner's click on Start begins a
 * recording, and the agent only ever learns the request's status — never a
 * meeting id, transcript or summary.
 *
 * Every query here runs on the service-role client, so each one carries an
 * explicit user_id filter.
 */

export const RECORDING_REQUEST_TTL_MS = 2 * 60_000
/** At most this many requests per user per window (any status). */
export const RECORDING_REQUEST_RATE = { limit: 5, windowMs: 10 * 60_000 } as const
/** How long after expiry a started/failed outcome is still accepted. */
export const DECISION_GRACE_MS = 60_000
/** A companion that polled within this window counts as connected. */
export const COMPANION_PRESENCE_WINDOW_MS = 3 * 60_000

export type RecordingRequestStatus = 'pending' | 'started' | 'declined' | 'expired' | 'failed'
export type RecordingRequestDecision = 'started' | 'declined' | 'failed'

export type RecordingRequestRow = {
  id: string
  user_id: string
  requester_label: string
  title: string
  status: RecordingRequestStatus
  created_at: string
  expires_at: string
  decided_at: string | null
}

export type CreateRecordingRequestInput = {
  title: string
  calendarEventId?: string | null
  participants?: string[]
  requester?: string | null
}

export type ServiceResult = { status: number; body: Record<string, unknown> }

export function isAgentCompanionRecordingEnabled(): boolean {
  return process.env.AGENT_COMPANION_RECORDING_ENABLED === '1'
}

export function companionFunnelLinks(origin: string) {
  return {
    download_url: `${origin}/download`,
    pricing_url: `${origin}/pricing`,
  }
}

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

export function requesterLabel(value: unknown): string {
  return clean(value, 40) || 'An agent'
}

/** The only shape an agent ever sees: no meeting id, transcript or summary. */
export function publicRecordingRequest(row: RecordingRequestRow, now: Date) {
  const expired = row.status === 'pending' && Date.parse(row.expires_at) <= now.getTime()
  return {
    id: row.id,
    status: (expired ? 'expired' : row.status) as RecordingRequestStatus,
    title: row.title,
    created_at: row.created_at,
    expires_at: row.expires_at,
    decided_at: row.decided_at,
  }
}

const SELECT_COLUMNS = 'id,user_id,requester_label,title,status,created_at,expires_at,decided_at'

export async function companionIsConnected(db: any, userId: string, now: Date): Promise<boolean> {
  const { data, error } = await db.from('companion_presence')
    .select('last_seen_at').eq('user_id', userId).maybeSingle()
  if (error || !data?.last_seen_at) return false
  return now.getTime() - Date.parse(data.last_seen_at) <= COMPANION_PRESENCE_WINDOW_MS
}

/** Called from the companion poll. Throttled in SQL to one write a minute. */
export async function touchCompanionPresence(db: any, userId: string, now: Date): Promise<void> {
  await db.rpc('touch_companion_presence', { p_user_id: userId, p_now: now.toISOString() })
}

async function expireStalePending(db: any, userId: string, now: Date) {
  await db.from('companion_recording_requests')
    .update({ status: 'expired', decided_at: now.toISOString() })
    .eq('user_id', userId).eq('status', 'pending').lte('expires_at', now.toISOString())
}

export async function createRecordingRequest(input: {
  db: any
  userId: string
  request: CreateRecordingRequestInput
  companionAllowed: boolean
  origin: string
  now: Date
}): Promise<ServiceResult> {
  const { db, userId, now } = input
  const links = companionFunnelLinks(input.origin)

  if (!input.companionAllowed) {
    return { status: 403, body: {
      status: 'no_companion',
      code: 'COMPANION_UPGRADE_REQUIRED',
      error: 'Recording through an agent uses the ScholarCal calendar companion, which is included with the Plus and Pro plans.',
      ...links,
    } }
  }
  if (!await companionIsConnected(db, userId, now)) {
    return { status: 409, body: {
      status: 'no_companion',
      code: 'NO_COMPANION',
      error: 'The ScholarCal calendar companion is not running on the owner\u2019s computer. Ask them to install or open it; recordings are made only by the companion.',
      ...links,
    } }
  }

  const title = clean(input.request.title, 120)
  if (!title) return { status: 400, body: { code: 'INVALID_REQUEST', error: 'title is required' } }

  if (input.request.calendarEventId) {
    const { data: event, error } = await db.from('user_events')
      .select('id').eq('id', input.request.calendarEventId).eq('user_id', userId).maybeSingle()
    if (error) return { status: 503, body: { code: 'REQUEST_UNAVAILABLE', error: 'Could not check the calendar event. Try again.' } }
    if (!event) return { status: 404, body: { code: 'EVENT_NOT_FOUND', error: 'No such event on the owner\u2019s calendar.' } }
  }

  await expireStalePending(db, userId, now)

  const since = new Date(now.getTime() - RECORDING_REQUEST_RATE.windowMs).toISOString()
  const { count, error: countError } = await db.from('companion_recording_requests')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId).gte('created_at', since)
  if (countError || typeof count !== 'number') {
    return { status: 503, body: { code: 'REQUEST_UNAVAILABLE', error: 'Could not file the recording request. Try again.' } }
  }
  if (count >= RECORDING_REQUEST_RATE.limit) {
    return { status: 429, body: { code: 'RATE_LIMITED', error: `At most ${RECORDING_REQUEST_RATE.limit} recording requests per 10 minutes.` } }
  }

  const participants = (input.request.participants ?? []).map((name) => clean(name, 120)).filter(Boolean).slice(0, 20)
  const { data: row, error } = await db.from('companion_recording_requests').insert({
    user_id: userId,
    requester_label: requesterLabel(input.request.requester),
    title,
    calendar_event_id: input.request.calendarEventId ?? null,
    participants,
    status: 'pending',
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + RECORDING_REQUEST_TTL_MS).toISOString(),
  }).select(SELECT_COLUMNS).single()

  if (error) {
    // The partial unique index allows one pending request per user.
    if (error.code === '23505') {
      return { status: 409, body: { code: 'REQUEST_ALREADY_PENDING', error: 'A recording request is already waiting for the owner. Check its status or wait for it to expire.' } }
    }
    return { status: 503, body: { code: 'REQUEST_UNAVAILABLE', error: 'Could not file the recording request. Try again.' } }
  }

  return { status: 202, body: {
    ...publicRecordingRequest(row, now),
    message: 'Waiting for the owner to click Start in the ScholarCal companion. Nothing is recorded until they do.',
  } }
}

export async function getRecordingRequest(db: any, userId: string, id: string, now: Date): Promise<ServiceResult> {
  const { data, error } = await db.from('companion_recording_requests')
    .select(SELECT_COLUMNS).eq('id', id).eq('user_id', userId).maybeSingle()
  if (error) return { status: 503, body: { code: 'REQUEST_UNAVAILABLE', error: 'Could not read the request. Try again.' } }
  if (!data) return { status: 404, body: { code: 'REQUEST_NOT_FOUND', error: 'No such recording request.' } }
  return { status: 200, body: publicRecordingRequest(data, now) }
}

/** The pending, unexpired request the companion should ask about, if any. */
export async function pendingRecordingRequestForCompanion(db: any, userId: string, now: Date) {
  const { data, error } = await db.from('companion_recording_requests')
    .select(SELECT_COLUMNS).eq('user_id', userId).eq('status', 'pending')
    .gt('expires_at', now.toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error || !data) return null
  return { id: data.id as string, title: data.title as string, requester: data.requester_label as string, expiresAt: data.expires_at as string }
}

/** The companion reports the owner's answer. Only a live pending request moves. */
export async function decideRecordingRequest(
  db: any,
  userId: string,
  id: string,
  decision: RecordingRequestDecision,
  now: Date,
): Promise<ServiceResult> {
  // A Start clicked just before expiry may take a few seconds to open the
  // microphone; its outcome is still accepted for a short grace period.
  const deadline = decision === 'declined' ? now : new Date(now.getTime() - DECISION_GRACE_MS)
  const { data, error } = await db.from('companion_recording_requests')
    .update({ status: decision, decided_at: now.toISOString() })
    .eq('id', id).eq('user_id', userId).eq('status', 'pending').gt('expires_at', deadline.toISOString())
    .select(SELECT_COLUMNS).maybeSingle()
  if (error) return { status: 503, body: { code: 'REQUEST_UNAVAILABLE', error: 'Could not record the answer.' } }
  if (!data) return { status: 409, body: { code: 'REQUEST_NOT_PENDING', error: 'This request already expired or was answered.' } }
  return { status: 200, body: publicRecordingRequest(data, now) }
}
