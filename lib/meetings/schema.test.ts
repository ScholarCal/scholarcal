import { describe, expect, it } from 'vitest'
import {
  startMeetingSchema,
  stopMeetingSchema,
  summaryGenerateSchema,
  recommendationsGenerateSchema,
  gmailDraftSchema,
  gmailSendSchema,
  gmailReplySchema,
  scheduleWithMeetSchema,
  confirmScheduleActionSchema,
} from './schema'

describe('meetings/schema.ts', () => {
  it('TC-MTG-01: startMeeting requires explicit consent true', () => {
    const result = startMeetingSchema.safeParse({
      title: 'Weekly sync',
      capture: { audio: true, screen: false },
      consent: { user_confirmed_recording: false, disclaimer_version: 'v1' },
    })

    expect(result.success).toBe(false)
  })

  it('TC-MTG-02: startMeeting parses valid payload and applies defaults', () => {
    const parsed = startMeetingSchema.parse({
      title: 'Weekly sync',
      meeting_url: 'https://meet.google.com/abc-defg-hij',
      capture: { audio: true, screen: false },
      consent: { user_confirmed_recording: true, disclaimer_version: 'v1' },
    })

    expect(parsed.source).toBe('manual')
    expect(parsed.meeting_url).toBe('https://meet.google.com/abc-defg-hij')
    expect(parsed.context.workspace).toBe('personal')
    expect(parsed.context.tags).toEqual([])
    expect(parsed.participants).toEqual([])
  })

  it('TC-MTG-03: stopMeeting applies defaults', () => {
    const parsed = stopMeetingSchema.parse({})
    expect(parsed.finalize).toBe(true)
    expect(parsed.generate_summary).toBe(true)
    expect(parsed.generate_recommendations).toBe(true)
  })

  it('TC-MTG-04: summary config validates token bounds', () => {
    const tooSmall = summaryGenerateSchema.safeParse({ max_tokens: 100 })
    expect(tooSmall.success).toBe(false)

    const ok = summaryGenerateSchema.safeParse({ max_tokens: 1200 })
    expect(ok.success).toBe(true)
  })

  it('TC-MTG-05: recommendations require allowed types', () => {
    const result = recommendationsGenerateSchema.safeParse({
      mode: 'live_assist',
      max_items: 5,
      types: ['questions', 'not_real'],
    })
    expect(result.success).toBe(false)
  })

  it('TC-MTG-06: gmail draft validates recipients', () => {
    const invalid = gmailDraftSchema.safeParse({
      to: ['bad-email'],
      subject: 'Hello',
      body_markdown: 'Body',
    })
    expect(invalid.success).toBe(false)

    const valid = gmailDraftSchema.safeParse({
      to: ['john@example.com'],
      subject: 'Hello',
      body_markdown: 'Body',
    })
    expect(valid.success).toBe(true)
  })

  it('TC-MTG-07: gmail send requires idempotency key', () => {
    const missing = gmailSendSchema.safeParse({
      to: ['john@example.com'],
      subject: 'Hello',
      body_markdown: 'Body',
    })
    expect(missing.success).toBe(false)
  })

  it('TC-MTG-08: gmail reply requires thread and message references', () => {
    const missing = gmailReplySchema.safeParse({
      body_markdown: 'Reply',
      idempotency_key: 'reply-123456',
    })
    expect(missing.success).toBe(false)
  })

  it('TC-MTG-09: schedule-with-meet validates core contract', () => {
    const parsed = scheduleWithMeetSchema.parse({
      intent: 'schedule_meeting',
      participants: [{ email: 'john@example.com', name: 'John' }],
      title: 'Planning sync',
      timeframe: 'next_week',
      duration_minutes: 45,
      timezone: 'America/New_York',
    })

    expect(parsed.proposal_mode).toBe('propose_slots')
    expect(parsed.slot_count).toBe(3)
    expect(parsed.send_email_invite).toBe(true)
  })

  it('TC-MTG-10: confirm schedule action requires ISO timestamp', () => {
    const bad = confirmScheduleActionSchema.safeParse({ selected_slot: 'next tuesday' })
    expect(bad.success).toBe(false)

    const ok = confirmScheduleActionSchema.safeParse({
      selected_slot: '2026-03-10T17:00:00.000Z',
      send_now: true,
    })
    expect(ok.success).toBe(true)
  })
})
