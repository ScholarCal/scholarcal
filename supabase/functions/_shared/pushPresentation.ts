/** Portable policy shared by Vercel and the scheduled Edge worker. */
export function normalizePushPrivateKey(value: string): string {
  let key = value.trim()
  // Dashboard/CI secrets are often pasted as JSON strings or base64 PEM files.
  if (key.startsWith('"')) {
    try { const parsed: unknown = JSON.parse(key); if (typeof parsed === 'string') key = parsed } catch { /* Validate below. */ }
  }
  if ((key.startsWith("'") && key.endsWith("'")) || (key.startsWith('"') && key.endsWith('"'))) key = key.slice(1, -1)
  key = key.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim()
  if (!key.includes('-----BEGIN PRIVATE KEY-----')) {
    try { key = atob(key.replace(/\s/g, '')).trim() } catch { throw new Error('Push signing key is malformed; configure a PKCS8 private key') }
  }
  const match = key.match(/^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)\s*-----END PRIVATE KEY-----$/)
  if (!match) throw new Error('Push signing key is malformed; configure a PKCS8 private key')
  const body = match[1].replace(/\s/g, '')
  try { atob(body) } catch { throw new Error('Push signing key is malformed; configure a PKCS8 private key') }
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`
}

export function pushPresentation(data: Record<string, unknown> | null | undefined, now = Date.now()) {
  const startsAt = typeof data?.start_time === 'string' ? Date.parse(data.start_time) : NaN
  const imminent = data?.kind === 'event_reminder' && Number.isFinite(startsAt) && startsAt >= now - 60_000 && startsAt <= now + 60 * 60_000
  const group = data?.contract_id ?? data?.approval_id ?? data?.event_id ?? data?.negotiation_id ?? data?.invitation_id ?? data?.agent_message_id ?? data?.kind ?? 'updates'
  const expires = typeof data?.expires_at === 'string' ? Date.parse(data.expires_at) : NaN
  // Never retain an old reminder in APNs/FCM for their multi-week default TTL.
  const ttl = Number.isFinite(expires) ? Math.max(0, Math.min(86400, Math.ceil((expires - now) / 1000))) : data?.kind === 'event_reminder' ? 3600 : 86400
  // NTF-018: a test the user just asked for must be seen now. As a plain
  // 'active' push, a Focus or Do Not Disturb filed it silently in Notification
  // Center, which read as "the test sends nothing".
  // DEV-036: an agent is waiting on the owner's answer, so the request must
  // get through a Focus or Do Not Disturb as well.
  const urgent = data?.kind === 'task_contract' || imminent || data?.kind === 'test_notification' || data?.kind === 'agent_approval'
  return { interruptionLevel: urgent ? 'time-sensitive' as const : 'active' as const, threadId: `scholarcal:${String(group).slice(0,100)}`, ttl, expiration: Math.floor(now / 1000) + ttl, channelId: data?.kind === 'event_reminder' ? 'scholarcal-reminders' : 'scholarcal-invitations' }
}

/** Older all-day reminders only have a local delivery time, with no timed start. */
export function reminderStartsAt(data?: Record<string, unknown> | null): number | null {
  if (data?.kind !== 'event_reminder' || data.all_day === true || data.all_day === 'true') return null
  if (data.all_day == null && data.local_time != null) return null
  const starts = typeof data.start_time === 'string' ? Date.parse(data.start_time) : NaN
  return Number.isFinite(starts) ? starts : null
}

type PushAlert = { title: string; body: string; data?: Record<string, unknown> | null }

// ---------------------------------------------------------------------------
// Event theme emoji (lib/calendar/eventEmoji.ts re-exports these). They live in
// this Deno-shared file so the reminders-dispatch edge function can use them
// without importing from outside supabase/functions.

const EVENT_EMOJI: Array<[RegExp, string]> = [
  [/\b(bible|church|worship|prayer|pray|sermon)\b/i, '✝️'],
  [/\b(exam|exams|quiz|quizzes|midterm|midterms|final|finals)\b/i, '📝'],
  [/\b(interview)\b/i, '💼'],
  [/\b(birthday|bday)\b/i, '🎂'],
  [/\b(flight|airport)\b/i, '✈️'],
  [/\b(doctor|dentist|clinic|checkup)\b/i, '🩺'],
  [/\b(gym|workout|workouts)\b/i, '🏋️'],
  [/\b(lunch|dinner|breakfast|brunch)\b/i, '🍽️'],
  [/\b(game|match)\b/i, '🏀'],
  [/\b(music|band|rehearsal|choir|concert)\b/i, '🎵'],
  [/\b(coding|hackathon)\b/i, '💻'],
  [/\b(class|lecture)\b/i, '📚'],
  [/(^|\s)(meeting|1:1|1-on-1|sync|standup)\b/i, '🤝'],
  [/\b(deadline|due)\b/i, '⏰'],
]
const TYPE_EMOJI: Record<string, string> = { assignment: '⏰', class: '📚', exam: '📝', meeting: '🤝', birthday: '🎂', task: '⏰' }
export const DEFAULT_EVENT_EMOJI = '🗓️'

/** True when the text already starts with an emoji (then no second one is added). */
export function startsWithEmoji(text: string | null | undefined): boolean {
  return /^\s*\p{Extended_Pictographic}/u.test(text ?? '')
}

/** A fitting emoji from the title, then the description, then the event type; 🗓️ otherwise. */
export function eventEmoji(event: { title?: string | null; description?: string | null; type?: string | null }): string {
  for (const text of [event.title ?? '', (event.description ?? '').slice(0, 300)]) {
    const rule = EVENT_EMOJI.find(([pattern]) => pattern.test(text))
    if (rule) return rule[1]
  }
  return TYPE_EMOJI[(event.type ?? '').toLowerCase()] ?? DEFAULT_EVENT_EMOJI
}

/** Prefixes the emoji unless the text already starts with one. */
export function withEventEmoji(text: string, emoji: string): string {
  return startsWithEmoji(text) ? text : `${emoji} ${text}`
}

/**
 * The reminder's push text: main's wording ("Reminder: X" / "X starts in 15
 * minutes.") with the event's emoji in front of the title. An event whose own
 * title starts with an emoji keeps it and gets no second one.
 */
export function reminderPushText(payload: { title: string; body: string; data?: Record<string, unknown> | null }) {
  if (payload.data?.kind !== 'event_reminder') return { title: payload.title, body: payload.body }
  const eventTitle = typeof payload.data.title === 'string' ? payload.data.title : payload.title
  if (startsWithEmoji(eventTitle)) return { title: payload.title, body: payload.body }
  const description = typeof payload.data.description === 'string' ? payload.data.description : null
  const type = typeof payload.data.source_type === 'string' ? payload.data.source_type : null
  return { title: withEventEmoji(payload.title, eventEmoji({ title: eventTitle, description, type })), body: payload.body }
}

function invitationCategory(data: PushAlert['data']) {
  switch (data?.kind) {
    case 'contact_request':
    case 'contact_request_received':
      return 'SCHOLARCAL_CONTACT_REQUEST'
    case 'calendar_invitation':
    case 'calendar_invitation_received':
    case 'event_assignment':
      return 'SCHOLARCAL_EVENT_INVITATION'
    case 'meeting_request':
    case 'a2a_meeting_proposal':
    case 'a2a_reschedule':
    case 'a2a_scheduling_update':
      // A missing time means review before accepting. Terminal replies and
      // paired moves aren't new invitations, even when they share the kind.
      if (!data.moveId && (data.decision == null || data.decision === 'counter')) return 'SCHOLARCAL_PROPOSAL'
  }
}

export function applePushPayload(payload: PushAlert, now = Date.now()) {
  const { data } = payload
  const presentation = pushPresentation(data, now)
  const invitation = invitationCategory(data)
  // NTF-016: timed event reminders and the iOS test notification (NTF-012) get
  // the expandable countdown category.
  const showsCountdown = reminderStartsAt(data) !== null || (
    data?.kind === 'test_notification' && typeof data.start_time === 'string' && Number.isFinite(Date.parse(data.start_time))
  )
  return {
    aps: {
      // Owner decision: timed reminders keep main's 'starts in N minutes' text
      // (NTF-016), with the event's theme emoji in front of the title (NTF-015).
      alert: reminderPushText(payload),
      sound: 'default',
      'thread-id': presentation.threadId,
      'interruption-level': presentation.interruptionLevel,
      ...(showsCountdown ? { category: 'SCHOLARCAL_EVENT_REMINDER' } : {}),
      ...(data?.kind === 'task_contract' ? { category: 'SCHOLARCAL_CONTRACT' } : {}),
      // DEV-036: the iPhone app registers this category with Approve and Decline buttons.
      ...(data?.kind === 'agent_approval' ? { category: 'SCHOLARCAL_APPROVAL' } : {}),
      ...(invitation ? { category: invitation } : {}),
    },
    data: data ?? {},
  }
}
