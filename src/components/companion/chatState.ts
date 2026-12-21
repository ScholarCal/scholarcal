/**
 * Pure state for the desktop companion's "Ask ScholarCal" chat (CMP-008).
 * The component only renders what these functions return, so the response
 * handling is tested without a DOM.
 */
import type { AgentConfirmAction } from './agentClient'

export type AskMeetingRef = {
  ref: string
  meeting_id: string
  title: string
  started_at: string | null
  app_link: string
  cited?: boolean
}
export type ClarifyOption = { ref: string; meeting_id: string; label: string }

export type ReplySegment =
  | { type: 'text'; text: string }
  | { type: 'cite'; ref: string; title: string; href: string | null }

export type AssistantTurn =
  | { role: 'assistant'; kind: 'answer'; segments: ReplySegment[]; clarify: { question: string; options: ClarifyOption[] } | null; indexPending: boolean }
  | { role: 'assistant'; kind: 'upgrade' | 'quota' | 'error'; text: string; actionHref: string | null; actionLabel: string | null }
  /** CMP-023: a reply from the ScholarCal assistant (scheduling, files, web). */
  | {
    role: 'assistant'; kind: 'agent'; text: string
    sources: Array<{ title: string; href: string }>
    confirm: AgentConfirmAction | null
    link: { href: string; label: string } | null
  }

export type ChatTurn = { role: 'user'; text: string } | AssistantTurn

/** In-session only: the panel keeps the last few exchanges and nothing is stored. */
export const MAX_TURNS = 12

export function appendTurns(history: ChatTurn[], ...turns: ChatTurn[]): ChatTurn[] {
  return [...history, ...turns].slice(-MAX_TURNS)
}

/** Same-origin app paths only; anything else is shown without a link. */
export function safeAppLink(link: unknown, origin: string): string | null {
  if (typeof link !== 'string' || !link.startsWith('/') || link.startsWith('//')) return null
  try {
    const url = new URL(link, origin)
    return url.origin === new URL(origin).origin ? url.toString() : null
  } catch {
    return null
  }
}

const CITATION = /\[(M\d+(?:\s*[,;]\s*M\d+)*)\]/g

/**
 * Splits a reply into text and meeting chips. "[M1]" and "[M2, M1]" both
 * become chips; a label with no matching meeting stays as plain text.
 */
export function replySegments(reply: string, meetings: AskMeetingRef[], origin: string): ReplySegment[] {
  const byRef = new Map(meetings.map((meeting) => [meeting.ref, meeting]))
  const segments: ReplySegment[] = []
  const pushText = (text: string) => {
    if (!text) return
    const last = segments[segments.length - 1]
    if (last?.type === 'text') last.text += text
    else segments.push({ type: 'text', text })
  }
  let cursor = 0
  for (const match of reply.matchAll(CITATION)) {
    const index = match.index ?? 0
    pushText(reply.slice(cursor, index))
    cursor = index + match[0].length
    const refs = match[1].split(/\s*[,;]\s*/)
    if (!refs.every((ref) => byRef.has(ref))) {
      pushText(match[0])
      continue
    }
    for (const ref of refs) {
      const meeting = byRef.get(ref)!
      segments.push({ type: 'cite', ref, title: meeting.title || 'Meeting', href: safeAppLink(meeting.app_link, origin) })
    }
  }
  pushText(reply.slice(cursor))
  return segments
}

function pricingLink(url: unknown, origin: string): string | null {
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url, origin)
    return parsed.origin === new URL(origin).origin && parsed.pathname === '/pricing' ? parsed.toString() : null
  } catch {
    return null
  }
}

/** Turns a POST /api/companion/ask response into the assistant's chat turn. */
export function askResultTurn(status: number, body: unknown, origin: string): AssistantTurn {
  const data = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (status === 403 && data.code === 'UPGRADE_REQUIRED') {
    const plan = typeof data.required_plan_name === 'string' ? data.required_plan_name : 'Pro'
    return {
      role: 'assistant', kind: 'upgrade',
      text: `Asking about your meetings is included with ScholarCal ${plan}.`,
      actionHref: pricingLink(data.upgrade_url, origin), actionLabel: `Upgrade to ${plan}`,
    }
  }
  if (status === 429) {
    const reset = typeof data.reset_at === 'string' && Number.isFinite(Date.parse(data.reset_at))
      ? ` It resets ${new Date(data.reset_at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}.`
      : ''
    return {
      role: 'assistant', kind: 'quota',
      text: `You've used this week's AI questions.${reset}`,
      actionHref: pricingLink(data.upgrade_url, origin), actionLabel: data.recommended_plan ? 'See plans' : null,
    }
  }
  if (status < 200 || status >= 300 || typeof data.reply !== 'string') {
    const text = status === 401 ? 'Your session expired. Sign in to ScholarCal again.'
      : typeof data.error === 'string' && status !== 400 ? data.error
        : 'Could not answer right now. Please try again.'
    return { role: 'assistant', kind: 'error', text, actionHref: null, actionLabel: null }
  }
  const meetings = Array.isArray(data.meetings) ? (data.meetings as AskMeetingRef[]) : []
  const rawClarify = data.clarify as { question?: unknown; options?: unknown } | undefined
  const options = Array.isArray(rawClarify?.options)
    ? (rawClarify!.options as ClarifyOption[]).filter((option) => typeof option?.label === 'string' && option.label.trim())
    : []
  return {
    role: 'assistant', kind: 'answer',
    segments: replySegments(data.reply, meetings, origin),
    clarify: typeof rawClarify?.question === 'string' && options.length ? { question: rawClarify.question, options } : null,
    indexPending: data.index_pending === true,
  }
}

/** Picking a clarify option re-asks the same question about that meeting. */
export function clarifyQuestion(question: string, option: ClarifyOption): string {
  return `${question.trim()} (in "${option.label.trim()}")`.slice(0, 1000)
}

/** The question a new submission sends, or null when there is nothing to send. */
export function normalizeQuestion(input: string): string | null {
  const question = input.trim()
  return question ? question.slice(0, 1000) : null
}

/** Compact countdown for the agenda rows: "now", "in 5 min", "in 1 h 20 min". */
export function startsInLabel(start: number, now: number): string {
  const minutes = Math.ceil((start - now) / 60_000)
  if (minutes <= 0) return 'now'
  if (minutes < 60) return `in ${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`
}

/**
 * The startRecording input for a panel "Record this meeting" request. Only the
 * title: a meeting URL would switch the start route to the external recorder
 * (and Zoom authorization) instead of the companion's local capture.
 */
export function recordingInputFor(pending: { id: string; title: string } | null, requestId: string | undefined): { title?: string } {
  return pending && requestId === pending.id ? { title: pending.title } : {}
}

export type DayGroup<T> = { key: string; label: string; items: T[] }

function localDayKey(time: number): string {
  const date = new Date(time)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

/** CMP-008: the at-a-glance agenda, grouped Today / Tomorrow / "Sat, Nov 21" in local time. */
export function groupAgendaByDay<T extends { starts: number }>(items: T[], now: number): DayGroup<T>[] {
  const today = localDayKey(now)
  const tomorrow = localDayKey(new Date(new Date(now).setHours(24, 0, 0, 0)).getTime())
  const groups: DayGroup<T>[] = []
  for (const item of [...items].sort((a, b) => a.starts - b.starts)) {
    const key = localDayKey(item.starts)
    let group = groups[groups.length - 1]
    if (!group || group.key !== key) {
      const label = key === today ? 'Today' : key === tomorrow ? 'Tomorrow'
        : new Date(item.starts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
      group = { key, label, items: [] }
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups
}
