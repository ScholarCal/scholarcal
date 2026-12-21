import type { ClarificationContractType } from '@/lib/assistant/clarificationContracts'
import type { NegotiateIntent, PreferredTimeOfDay } from '@/lib/scheduling/schema'

type CandidateContact = {
  id: string
  name: string
  email: string | null
}

export type BookingClarificationPayload = {
  action: 'negotiate_meeting'
  with: string
  title: string
  duration_minutes?: number | null
  exact_time?: string | null
  preferred_dates?: string[]
  preferred_time_of_day?: PreferredTimeOfDay | null
  location?: string | null
  conferencing?: 'meet' | 'zoom' | 'teams' | null
  urgency?: 'low' | 'normal' | 'high'
  message?: string
  candidate_contacts?: CandidateContact[]
}

const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
}

function toIsoDate(date: Date) {
  return date.toISOString().slice(0, 10)
}

function addDays(date: Date, amount: number) {
  const next = new Date(date)
  next.setUTCDate(next.getUTCDate() + amount)
  return next
}

function normalizePayload(payload: Record<string, unknown> | null | undefined): BookingClarificationPayload | null {
  if (!payload || payload.action !== 'negotiate_meeting') return null

  const withValue = typeof payload.with === 'string' ? payload.with.trim() : ''
  const title = typeof payload.title === 'string' ? payload.title.trim() : ''
  if (!withValue || !title) return null

  return {
    action: 'negotiate_meeting',
    with: withValue,
    title,
    duration_minutes: typeof payload.duration_minutes === 'number' ? payload.duration_minutes : null,
    exact_time: typeof payload.exact_time === 'string' ? payload.exact_time : undefined,
    preferred_dates: Array.isArray(payload.preferred_dates)
      ? payload.preferred_dates.filter((value): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value))
      : [],
    preferred_time_of_day: payload.preferred_time_of_day === 'morning'
      || payload.preferred_time_of_day === 'afternoon'
      || payload.preferred_time_of_day === 'evening'
      || payload.preferred_time_of_day === 'night'
      || payload.preferred_time_of_day === 'any'
      ? payload.preferred_time_of_day
      : null,
    location: typeof payload.location === 'string' ? payload.location : null,
    conferencing: payload.conferencing === 'meet' || payload.conferencing === 'zoom' || payload.conferencing === 'teams'
      ? payload.conferencing
      : null,
    urgency: payload.urgency === 'low' || payload.urgency === 'high' ? payload.urgency : 'normal',
    message: typeof payload.message === 'string' ? payload.message : undefined,
    candidate_contacts: Array.isArray(payload.candidate_contacts)
      ? payload.candidate_contacts
        .map((candidate) => {
          if (!candidate || typeof candidate !== 'object') return null
          const entry = candidate as Record<string, unknown>
          if (typeof entry.id !== 'string' || typeof entry.name !== 'string') return null
          return {
            id: entry.id,
            name: entry.name,
            email: typeof entry.email === 'string' ? entry.email : null,
          }
        })
        .filter((candidate): candidate is CandidateContact => !!candidate)
      : [],
  }
}

export function normalizeBookingIntent(intent: NegotiateIntent | BookingClarificationPayload): BookingClarificationPayload {
  return {
    action: 'negotiate_meeting',
    with: intent.with,
    title: intent.title,
    duration_minutes: intent.duration_minutes ?? null,
    exact_time: intent.exact_time,
    preferred_dates: intent.preferred_dates ?? [],
    preferred_time_of_day: intent.preferred_time_of_day ?? null,
    location: intent.location ?? null,
    conferencing: intent.conferencing ?? null,
    urgency: intent.urgency ?? 'normal',
    message: intent.message,
    candidate_contacts: 'candidate_contacts' in intent ? intent.candidate_contacts ?? [] : [],
  }
}

export function extractDurationMinutes(message: string): number | null {
  const normalized = message.trim().toLowerCase()
  if (!normalized) return null

  const hourMinuteMatch = normalized.match(/\b(\d+)\s*hour(?:s)?(?:\s+and\s+(\d+)\s*minute(?:s)?)?\b/)
  if (hourMinuteMatch) {
    const hours = Number(hourMinuteMatch[1] ?? 0)
    const minutes = Number(hourMinuteMatch[2] ?? 0)
    const total = hours * 60 + minutes
    return total > 0 ? total : null
  }

  const minuteMatch = normalized.match(/\b(\d+)\s*(?:minute|minutes|min|mins)\b/)
  if (minuteMatch) {
    const minutes = Number(minuteMatch[1] ?? 0)
    return minutes > 0 ? minutes : null
  }

  const hourMatch = normalized.match(/\b(\d+)\s*(?:hour|hours|hr|hrs)\b/)
  if (hourMatch) {
    const hours = Number(hourMatch[1] ?? 0)
    return hours > 0 ? hours * 60 : null
  }

  if (/\ban hour and a half\b/.test(normalized)) return 90
  if (/\bhalf an hour\b/.test(normalized) || /\bhalf hour\b/.test(normalized)) return 30
  if (/\ban hour\b/.test(normalized)) return 60

  return null
}

function nextWeekdayFrom(baseDate: Date, weekday: number, explicitNext: boolean) {
  const current = baseDate.getUTCDay()
  let delta = (weekday - current + 7) % 7
  if (delta === 0 || explicitNext) {
    delta = delta === 0 ? 7 : delta
  }
  return addDays(baseDate, delta)
}

export function inferPreferredTimeOfDay(message: string): PreferredTimeOfDay | null {
  const normalized = message.toLowerCase()
  if (/\bany(?:time)?\b/.test(normalized)) return 'any'
  if (/\bmorning\b/.test(normalized)) return 'morning'
  if (/\bafternoon\b/.test(normalized)) return 'afternoon'
  if (/\b(?:tonight|night)\b/.test(normalized)) return 'night'
  if (/\bevening\b/.test(normalized) || /\bafter work\b/.test(normalized)) {
    return 'evening'
  }
  return null
}

export function inferPreferredDates(message: string, todayIso: string): string[] {
  const normalized = message.toLowerCase()
  const baseDate = new Date(`${todayIso}T00:00:00.000Z`)
  const dates = new Set<string>()

  for (const match of normalized.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) {
    dates.add(match[1]!)
  }

  if (/\btoday\b/.test(normalized) || /\blater today\b/.test(normalized) || /\btonight\b/.test(normalized)) {
    dates.add(todayIso)
  }

  if (/\btomorrow\b/.test(normalized)) {
    dates.add(toIsoDate(addDays(baseDate, 1)))
  }

  if (/\bnext week\b/.test(normalized)) {
    const monday = nextWeekdayFrom(baseDate, 1, true)
    for (let offset = 0; offset < 5; offset += 1) {
      dates.add(toIsoDate(addDays(monday, offset)))
    }
  }

  if (/\b(?:this weekend|weekend)\b/.test(normalized)) {
    const saturday = nextWeekdayFrom(baseDate, 6, false)
    dates.add(toIsoDate(saturday))
    dates.add(toIsoDate(addDays(saturday, 1)))
  }

  for (const match of normalized.matchAll(/\b(?:(next|this)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g)) {
    const modifier = match[1] ?? ''
    const weekday = WEEKDAY_INDEX[match[2]!]
    const target = nextWeekdayFrom(baseDate, weekday, modifier === 'next')
    dates.add(toIsoDate(target))
  }

  return [...dates].sort()
}

function extractEmail(message: string): string | null {
  const match = message.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)
  return match ? match[0].toLowerCase() : null
}

function resolveContactCandidate(message: string, candidates: CandidateContact[]): CandidateContact | null {
  const normalized = message.trim().toLowerCase()
  if (!normalized || candidates.length === 0) return null

  const exact = candidates.find((candidate) => candidate.name.trim().toLowerCase() === normalized)
  if (exact) return exact

  const partialMatches = candidates.filter((candidate) => normalized.includes(candidate.name.trim().toLowerCase()))
  if (partialMatches.length === 1) return partialMatches[0]

  return null
}

// A pending clarification is meant to be answered on the very next turn. If
// the user instead moves on to a longer, unrelated message, treat words like
// "tomorrow" or a time of day as coincidental rather than as an answer to the
// stale question — otherwise a fresh, unrelated request (e.g. scheduling a
// train) can be silently merged into an old contract's target contact/title.
const MAX_DIRECT_ANSWER_WORDS = 12

function mentionsBookingSubject(message: string, payload: BookingClarificationPayload): boolean {
  const normalized = message.toLowerCase()
  const withToken = payload.with.split('@')[0]?.trim().toLowerCase()
  if (withToken && withToken.length > 2 && normalized.includes(withToken)) return true

  const titleTokens = payload.title.toLowerCase().split(/\s+/).filter((word) => word.length > 3)
  return titleTokens.some((word) => normalized.includes(word))
}

function looksLikeDirectAnswer(message: string, payload: BookingClarificationPayload): boolean {
  const wordCount = message.trim().split(/\s+/).filter(Boolean).length
  if (wordCount === 0) return false
  if (wordCount <= MAX_DIRECT_ANSWER_WORDS) return true
  return mentionsBookingSubject(message, payload)
}

function mergeBookingMessageSignals(
  message: string,
  payload: BookingClarificationPayload,
  todayIso: string,
) {
  const durationMinutes = extractDurationMinutes(message)
  // Parse clock notation only. The model supplies semantic day parts.
  const clock = message.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?m\.?\b/i)
  const exact = clock ? String(Number(clock[1]) % 12 + (clock[3].toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0') + ':' + (clock[2] ?? '00')
    : message.match(/\b(?:[01]\d|2[0-3]):[0-5]\d\b/)?.[0]
  const preferredDates = inferPreferredDates(message, todayIso)
  const preferredTimeOfDay = inferPreferredTimeOfDay(message)
  const email = extractEmail(message)
  const candidate = resolveContactCandidate(message, payload.candidate_contacts ?? [])

  return {
    merged: {
      ...payload,
      with: email ?? candidate?.email ?? payload.with,
      duration_minutes: durationMinutes ?? payload.duration_minutes ?? null,
      exact_time: exact ?? payload.exact_time,
      preferred_dates: preferredDates.length > 0 ? preferredDates : payload.preferred_dates ?? [],
      preferred_time_of_day: preferredTimeOfDay ?? payload.preferred_time_of_day ?? null,
      candidate_contacts: email || candidate?.email ? [] : payload.candidate_contacts ?? [],
    },
    didResolveDuration: !!durationMinutes,
    didResolveContact: !!(email || candidate?.email),
    didResolvePreferredWindow: !!exact || preferredDates.length > 0 || !!preferredTimeOfDay,
  }
}

export function buildBookingDurationClarificationMessage(payload: Pick<BookingClarificationPayload, 'with' | 'title'>) {
  return `How long should "${payload.title}" with ${payload.with} be?`
}

export function buildBookingContactClarificationMessage(
  payload: Pick<BookingClarificationPayload, 'with'> & { candidate_contacts?: CandidateContact[] },
) {
  if (payload.candidate_contacts && payload.candidate_contacts.length > 1) {
    const summary = payload.candidate_contacts
      .map((candidate) => candidate.email ? `${candidate.name} (${candidate.email})` : candidate.name)
      .join(', ')
    return `I found multiple contacts for "${payload.with}": ${summary}. Which one should I use?`
  }

  return `I couldn't resolve "${payload.with}" to a contact email. Which email address should I use?`
}

export function buildBookingPreferredWindowClarificationMessage(payload: Pick<BookingClarificationPayload, 'title' | 'with'>) {
  return `What day or time window should I target for "${payload.title}" with ${payload.with}? For example: tomorrow afternoon or Friday morning.`
}

export function resolveBookingIntentFromContract(
  message: string,
  contractType: ClarificationContractType,
  payload: Record<string, unknown> | null | undefined,
  todayIso: string,
): BookingClarificationPayload | null {
  const bookingPayload = normalizePayload(payload)
  if (!bookingPayload) return null
  if (!looksLikeDirectAnswer(message, bookingPayload)) return null
  const mergedSignals = mergeBookingMessageSignals(message, bookingPayload, todayIso)

  switch (contractType) {
    case 'booking_duration':
      return mergedSignals.didResolveDuration ? mergedSignals.merged : null
    case 'booking_contact':
      return mergedSignals.didResolveContact ? mergedSignals.merged : null
    case 'booking_preferred_window':
      return mergedSignals.didResolvePreferredWindow ? mergedSignals.merged : null
    default:
      return null
  }
}

export function buildBookingContractResolutionPayload(
  contractType: ClarificationContractType,
  payload: BookingClarificationPayload,
) {
  switch (contractType) {
    case 'booking_duration':
      return {
        action: 'negotiate_meeting',
        duration_minutes: payload.duration_minutes,
      }
    case 'booking_contact':
      return {
        action: 'negotiate_meeting',
        with: payload.with,
      }
    case 'booking_preferred_window':
      return {
        action: 'negotiate_meeting',
        exact_time: payload.exact_time,
        preferred_dates: payload.preferred_dates ?? [],
        preferred_time_of_day: payload.preferred_time_of_day ?? null,
      }
    default:
      return {
        action: 'negotiate_meeting',
      }
  }
}
