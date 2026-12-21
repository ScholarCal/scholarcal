/**
 * Capability-scoped provider interfaces.
 *
 * Each interface is one capability (conferencing, calendar, mail). Callers —
 * including agents — receive only the interface they need, so code holding a
 * CalendarProvider cannot reach mail. Adapters wrap the existing integration
 * modules (google.ts / microsoft.ts) and, later, remote MCP servers.
 *
 * Contract: capability methods NEVER throw for expected failures
 * (disconnected account, expired token, upstream API error) — they return a
 * failed result. Event commits must succeed even when a side-effect fails.
 */

import type { ConferencingResult, NormalizedEvent } from '@/lib/integrations/types'

export type ConferencingType = 'meet' | 'teams' | 'zoom'

export type ConferencingInput = {
  title: string
  start_time: string // ISO datetime
  end_time: string   // ISO datetime
  description?: string | null
  location?: string | null
  /** Target calendar for providers that need one (defaults to 'primary'). */
  calendarId?: string
}

export type ConferencingOutcome = {
  conferencing: ConferencingResult
  /** Provider-side event id created for the meeting (mirror link), if any. */
  externalEventId: string | null
}

export interface ConferencingProvider {
  readonly type: ConferencingType
  createMeeting(input: ConferencingInput): Promise<ConferencingOutcome>
}

export interface CalendarProvider {
  readonly id: string
  listEvents(range: { start: Date; end: Date }): Promise<NormalizedEvent[]>
}

export type MailMessageSummary = {
  id: string
  subject: string | null
  from: string | null
  snippet: string | null
  received_at: string | null
}

export type MailDraftInput = {
  to: string[]
  subject: string
  body: string
}

export interface MailProvider {
  readonly id: string
  searchMessages(query: string, limit?: number): Promise<MailMessageSummary[]>
  createDraft(input: MailDraftInput): Promise<{ draftId: string | null }>
}

export function failedConferencing(
  error: string,
  type: ConferencingResult['type'] = 'none',
): ConferencingOutcome {
  return {
    conferencing: {
      type,
      conferenceLink: null,
      conferenceId: null,
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'failed',
      error,
    },
    externalEventId: null,
  }
}
