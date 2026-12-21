import { describe, expect, it } from 'vitest'
import {
  createNegotiationSchema,
  proposeSlotsSchema,
  acceptSlotSchema,
  finalizeNegotiationSchema,
} from './schema'

describe('bookings/schema.ts', () => {
  it('TC-BOOK-01: create negotiation parses valid payload with defaults', () => {
    const parsed = createNegotiationSchema.parse({
      host_agent_id: 'agent-host',
      guest_agent: { agent_id: 'agent-guest', endpoint: 'https://guest.example.com/hook' },
      title: 'Family planning sync',
      duration_minutes: 30,
      timeframe_start: '2026-03-03T13:00:00.000Z',
      timeframe_end: '2026-03-10T23:00:00.000Z',
      timezone: 'America/New_York',
      idempotency_key: 'neg-family-20260303',
    })

    expect(parsed.constraints.min_notice_minutes).toBe(60)
  })

  it('TC-BOOK-02: create negotiation rejects bad timeframe/date', () => {
    const result = createNegotiationSchema.safeParse({
      host_agent_id: 'agent-host',
      guest_agent: { agent_id: 'agent-guest' },
      title: 'Bad payload',
      duration_minutes: 30,
      timeframe_start: 'next week',
      timeframe_end: '2026-03-10T23:00:00.000Z',
      timezone: 'America/New_York',
      idempotency_key: 'neg-12345678',
    })

    expect(result.success).toBe(false)
  })

  it('TC-BOOK-03: propose slots requires at least one slot', () => {
    const result = proposeSlotsSchema.safeParse({
      negotiation_id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9',
      by_agent_id: 'agent-host',
      slots: [],
    })

    expect(result.success).toBe(false)
  })

  it('TC-BOOK-04: accept slot requires candidate id', () => {
    const result = acceptSlotSchema.safeParse({
      negotiation_id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9',
      by_agent_id: 'agent-host',
    })
    expect(result.success).toBe(false)
  })

  it('TC-BOOK-05: finalize negotiation defaults lock ttl', () => {
    const parsed = finalizeNegotiationSchema.parse({
      negotiation_id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9',
      candidate_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf',
    })

    expect(parsed.lock_ttl_seconds).toBe(180)
    expect(parsed.require_fresh_conflict_check).toBe(true)
  })
})
