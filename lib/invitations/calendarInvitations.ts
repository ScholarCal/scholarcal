import { z } from 'zod'

const flexibleFields = {
  duration_minutes: z.number().int().min(15).max(480).optional().nullable(),
  timeframe_start: z.string().datetime({ offset: true }).optional().nullable(),
  timeframe_end: z.string().datetime({ offset: true }).optional().nullable(),
}

export const createCalendarInvitationSchema = z.object({
  sender_event_id: z.string().uuid(),
  connection_id: z.string().uuid(),
  kind: z.enum(['fixed', 'flexible']).default('fixed'),
  timezone: z.string().trim().min(1).max(100).default('UTC'),
  message: z.string().trim().max(2000).optional().nullable(),
  idempotency_key: z.string().trim().min(8).max(200),
  ...flexibleFields,
}).superRefine((value, context) => {
  if (value.kind !== 'flexible') return
  if (value.duration_minutes == null) {
    context.addIssue({ code: 'custom', path: ['duration_minutes'], message: 'Required for a flexible invitation' })
  }
  if (!value.timeframe_start) {
    context.addIssue({ code: 'custom', path: ['timeframe_start'], message: 'Required for a flexible invitation' })
  }
  if (!value.timeframe_end) {
    context.addIssue({ code: 'custom', path: ['timeframe_end'], message: 'Required for a flexible invitation' })
  }
  if (
    value.timeframe_start
    && value.timeframe_end
    && new Date(value.timeframe_end).getTime() <= new Date(value.timeframe_start).getTime()
  ) {
    context.addIssue({ code: 'custom', path: ['timeframe_end'], message: 'Must be after timeframe_start' })
  }
})

export const CALENDAR_INVITATION_STATUSES = [
  'pending',
  'accepted',
  'negotiation_pending',
  'declined',
  'cancelled',
] as const

export type CalendarInvitationStatus = (typeof CALENDAR_INVITATION_STATUSES)[number]
export type CalendarInvitationKind = 'fixed' | 'flexible'

export type CalendarInvitationRow = {
  id: string
  sender_user_id: string
  recipient_user_id: string
  sender_name: string
  sender_email: string
  recipient_name: string
  recipient_email: string
  invitation_kind: CalendarInvitationKind
  status: CalendarInvitationStatus
  event_title: string
  event_description: string | null
  event_location: string | null
  event_color: string | null
  proposed_start_time: string
  proposed_end_time: string
  all_day: boolean
  timezone: string
  duration_minutes: number
  timeframe_start: string | null
  timeframe_end: string | null
  message: string | null
  created_at: string
  responded_at: string | null
  responded_via?: 'app' | 'link' | 'sms' | null
  cancelled_at: string | null
}

export type NegotiationJobSummary = {
  id: string
  invitation_id: string
  reason: 'flexible_request' | 'fixed_conflict'
  status: 'pending' | 'claimed' | 'negotiating' | 'completed' | 'failed' | 'cancelled'
}

export type CalendarInvitationView = {
  id: string
  direction: 'incoming' | 'outgoing'
  peer: { name: string; email: string }
  kind: CalendarInvitationKind
  status: CalendarInvitationStatus
  event: {
    title: string
    description: string | null
    location: string | null
    color: string | null
    start_time: string
    end_time: string
    all_day: boolean
    timezone: string
    duration_minutes: number
    timeframe_start: string | null
    timeframe_end: string | null
  }
  message: string | null
  negotiation: { id: string; reason: string; status: string } | null
  created_at: string
  responded_at: string | null
  responded_via: 'app' | 'link' | 'sms' | null
  cancelled_at: string | null
}

export function toCalendarInvitationView(
  row: CalendarInvitationRow,
  userId: string,
  job?: NegotiationJobSummary,
): CalendarInvitationView {
  const incoming = row.recipient_user_id === userId
  return {
    id: row.id,
    direction: incoming ? 'incoming' : 'outgoing',
    peer: incoming
      ? { name: row.sender_name, email: row.sender_email }
      : { name: row.recipient_name, email: row.recipient_email },
    kind: row.invitation_kind,
    status: row.status,
    event: {
      title: row.event_title,
      description: row.event_description,
      location: row.event_location,
      color: row.event_color,
      start_time: row.proposed_start_time,
      end_time: row.proposed_end_time,
      all_day: row.all_day,
      timezone: row.timezone,
      duration_minutes: row.duration_minutes,
      timeframe_start: row.timeframe_start,
      timeframe_end: row.timeframe_end,
    },
    message: row.message,
    negotiation: job ? { id: job.id, reason: job.reason, status: job.status } : null,
    created_at: row.created_at,
    responded_at: row.responded_at,
    responded_via: row.responded_via ?? null,
    cancelled_at: row.cancelled_at,
  }
}

export function calendarInvitationErrorStatus(error: { code?: string; message?: string }): number {
  if (error.code === 'P0002') return 404
  if (error.code === '23505') return 409
  if (error.code === '42501') return 403
  if (error.code === '22023' || error.code === '23514') return 400
  return 500
}
