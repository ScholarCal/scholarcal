import { describe, expect, it } from 'vitest'
import {
  calendarInvitationErrorStatus,
  createCalendarInvitationSchema,
  toCalendarInvitationView,
  type CalendarInvitationRow,
} from './calendarInvitations'

const fixedInput = {
  sender_event_id: '11111111-1111-4111-8111-111111111111',
  connection_id: '22222222-2222-4222-8222-222222222222',
  kind: 'fixed' as const,
  timezone: 'America/New_York',
  idempotency_key: 'invite-command-1',
}

describe('calendar invitation input contract', () => {
  it('accepts a fixed invitation without negotiation-window fields', () => {
    expect(createCalendarInvitationSchema.parse(fixedInput)).toMatchObject({ kind: 'fixed' })
  })

  it('requires a bounded duration and valid window for flexible invitations', () => {
    const missing = createCalendarInvitationSchema.safeParse({ ...fixedInput, kind: 'flexible' })
    expect(missing.success).toBe(false)

    const reversed = createCalendarInvitationSchema.safeParse({
      ...fixedInput,
      kind: 'flexible',
      duration_minutes: 30,
      timeframe_start: '2026-08-20T14:00:00.000Z',
      timeframe_end: '2026-08-20T13:00:00.000Z',
    })
    expect(reversed.success).toBe(false)

    expect(createCalendarInvitationSchema.parse({
      ...fixedInput,
      kind: 'flexible',
      duration_minutes: 30,
      timeframe_start: '2026-08-20T13:00:00.000Z',
      timeframe_end: '2026-08-22T13:00:00.000Z',
    })).toMatchObject({ duration_minutes: 30 })
  })
})

describe('participant-safe invitation views', () => {
  const row: CalendarInvitationRow = {
    id: 'invitation-1',
    sender_user_id: 'sender-user',
    recipient_user_id: 'recipient-user',
    sender_name: 'Ada',
    sender_email: 'ada@example.com',
    recipient_name: 'Grace',
    recipient_email: 'grace@example.com',
    invitation_kind: 'fixed',
    status: 'pending',
    event_title: 'Research sync',
    event_description: null,
    event_location: 'Library',
    event_color: '#2563eb',
    proposed_start_time: '2026-08-21T13:00:00.000Z',
    proposed_end_time: '2026-08-21T14:00:00.000Z',
    all_day: false,
    timezone: 'America/New_York',
    duration_minutes: 60,
    timeframe_start: null,
    timeframe_end: null,
    message: 'Does this work?',
    created_at: '2026-07-15T12:00:00.000Z',
    responded_at: null,
    cancelled_at: null,
  }

  it('shows the sender to the recipient and strips internal IDs/DIDs', () => {
    const view = toCalendarInvitationView(row, 'recipient-user')
    expect(view).toMatchObject({
      id: 'invitation-1',
      direction: 'incoming',
      peer: { name: 'Ada', email: 'ada@example.com' },
      event: { title: 'Research sync', location: 'Library' },
    })
    expect(JSON.stringify(view)).not.toContain('sender-user')
    expect(JSON.stringify(view)).not.toContain('recipient-user')
    expect(JSON.stringify(view)).not.toContain('did:')
  })

  it('exposes a pending negotiation truthfully without claiming completion', () => {
    const view = toCalendarInvitationView(
      { ...row, invitation_kind: 'flexible', status: 'negotiation_pending' },
      'recipient-user',
      { id: 'job-1', invitation_id: row.id, reason: 'flexible_request', status: 'pending' },
    )
    expect(view.negotiation).toEqual({ id: 'job-1', reason: 'flexible_request', status: 'pending' })
  })
})

describe('invitation database error mapping', () => {
  it('maps participant and validation failures without treating them as server success', () => {
    expect(calendarInvitationErrorStatus({ code: '42501' })).toBe(403)
    expect(calendarInvitationErrorStatus({ code: 'P0002' })).toBe(404)
    expect(calendarInvitationErrorStatus({ code: '23505' })).toBe(409)
    expect(calendarInvitationErrorStatus({ code: '22023' })).toBe(400)
    expect(calendarInvitationErrorStatus({ code: 'XX000' })).toBe(500)
  })
})
