/**
 * Agent-to-Agent Communication Protocol types.
 */

export type MeetingProposalPayload = {
  title: string
  durationMinutes: number
  proposedTimes: { start: string; end: string }[]
  location?: string
  conferencing?: 'meet' | 'zoom' | 'teams'
  preferredTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night' | 'any'
  urgency: 'low' | 'normal' | 'high'
  message?: string
}

export type AvailabilityQueryPayload = {
  dateRange: { start: string; end: string }
  durationMinutes: number
  preferredTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'night' | 'any'
}

export type AvailabilityResponsePayload = {
  availableSlots: { start: string; end: string }[]
  unavailableDates?: string[]
  message?: string
}

export type CounterProposalPayload = {
  reason: string
  alternativeTimes: { start: string; end: string }[]
  title?: string
  durationMinutes?: number
  conferencing?: 'meet' | 'zoom' | 'teams'
}

export type AcceptPayload = {
  acceptedTime: { start: string; end: string }
  eventId?: string
  message?: string
  conferencing?: 'meet' | 'zoom' | 'teams'
}

export type DeclinePayload = {
  reason: string
  suggestReschedule: boolean
  alternativeTimes?: { start: string; end: string }[]
}

export type CancelPayload = {
  reason: string
  eventId?: string
}

export type AgentMessageType =
  | 'meeting_proposal'
  | 'availability_query'
  | 'availability_response'
  | 'counter_proposal'
  | 'accept'
  | 'decline'
  | 'cancel'

export type AgentMessagePayload =
  | MeetingProposalPayload
  | AvailabilityQueryPayload
  | AvailabilityResponsePayload
  | CounterProposalPayload
  | AcceptPayload
  | DeclinePayload
  | CancelPayload
