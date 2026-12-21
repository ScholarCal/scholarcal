/**
 * Bridges A2A messages to ScholarCal's negotiation engine for the
 * schedule_meeting skill: parse a meeting request out of an A2A message,
 * and map a negotiation's state back to an A2A Task.
 */

import type { A2ATask, A2ATaskState } from './types'

export type A2AMessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'data'; data: Record<string, unknown> }

export type A2AMessage = {
  role?: string
  parts?: A2AMessagePart[]
  messageId?: string
}

export type ParsedMeetingRequest = {
  targetEmail: string
  title: string
  durationMinutes: number
  preferredDates?: string[]
  preferredTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'any'
  message?: string
}

function firstDataPart(message: A2AMessage): Record<string, unknown> | null {
  const part = message.parts?.find((p): p is { kind: 'data'; data: Record<string, unknown> } => p.kind === 'data')
  return part?.data ?? null
}

function joinedText(message: A2AMessage): string {
  return (message.parts ?? [])
    .filter((p): p is { kind: 'text'; text: string } => p.kind === 'text')
    .map((p) => p.text)
    .join(' ')
    .trim()
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i

/**
 * Extract a meeting request from an A2A message. Prefers a structured data
 * part ({ targetEmail, title, durationMinutes, ... }); falls back to scraping
 * an email + a duration out of free text. Returns null if no target email.
 */
export function parseMeetingRequest(message: A2AMessage): ParsedMeetingRequest | null {
  const data = firstDataPart(message)
  const text = joinedText(message)

  const targetEmail =
    (typeof data?.targetEmail === 'string' && data.targetEmail) ||
    (typeof data?.email === 'string' && data.email) ||
    text.match(EMAIL_RE)?.[0] ||
    ''
  if (!targetEmail) return null

  const durationFromData = typeof data?.durationMinutes === 'number' ? data.durationMinutes : undefined
  const durationFromText = text.match(/(\d+)\s*(?:min|minute|minutes)\b/i)?.[1]
  const hourFromText = text.match(/(\d+(?:\.\d+)?)\s*(?:hour|hours|hr)\b/i)?.[1]
  const durationMinutes =
    durationFromData ??
    (durationFromText ? Number(durationFromText) : undefined) ??
    (hourFromText ? Math.round(Number(hourFromText) * 60) : undefined) ??
    30

  const title =
    (typeof data?.title === 'string' && data.title) ||
    (text ? text.slice(0, 120) : 'Meeting')

  const preferredTimeOfDay = (
    ['morning', 'afternoon', 'evening', 'any'] as const
  ).find((t) => (typeof data?.preferredTimeOfDay === 'string' ? data.preferredTimeOfDay === t : new RegExp(`\\b${t}`, 'i').test(text)))

  const preferredDates = Array.isArray(data?.preferredDates)
    ? (data!.preferredDates as unknown[]).filter((d): d is string => typeof d === 'string')
    : text.match(/\d{4}-\d{2}-\d{2}/g) ?? undefined

  return {
    targetEmail,
    title,
    durationMinutes,
    ...(preferredDates && preferredDates.length > 0 ? { preferredDates } : {}),
    ...(preferredTimeOfDay ? { preferredTimeOfDay } : {}),
    message: text || undefined,
  }
}

/** Map a ScholarCal negotiation status to an A2A task state. */
export function negotiationStateToTaskState(status: string): A2ATaskState {
  switch (status) {
    case 'agreed':
      return 'completed'
    case 'declined':
    case 'cancelled':
      return 'failed'
    case 'open':
    default:
      return 'working'
  }
}

export function negotiationToTask(negotiation: {
  id: string
  conversation_id: string
  status: string
  agreed_time_start?: string | null
  agreed_time_end?: string | null
}): A2ATask {
  return {
    id: negotiation.id,
    contextId: negotiation.conversation_id,
    kind: 'task',
    status: {
      state: negotiationStateToTaskState(negotiation.status),
      timestamp: new Date().toISOString(),
    },
    metadata: {
      agreedTimeStart: negotiation.agreed_time_start ?? null,
      agreedTimeEnd: negotiation.agreed_time_end ?? null,
    },
  }
}
