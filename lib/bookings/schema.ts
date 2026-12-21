import { z } from 'zod'

const uuidSchema = z.string().uuid()
const isoDateTimeSchema = z.string().datetime()

export const negotiationStatusSchema = z.enum([
  'proposed',
  'countered',
  'agreed',
  'finalizing',
  'finalized',
  'expired',
  'canceled',
  'failed',
])

export const negotiationMessageTypeSchema = z.enum([
  'proposal',
  'counter',
  'accept',
  'reject',
  'cancel',
  'system',
])

export const agentParticipantSchema = z.object({
  agent_id: z.string().min(1).max(120),
  endpoint: z.string().url().optional(),
  owner_user_id: uuidSchema.optional(),
  display_name: z.string().min(1).max(200).optional(),
})

export const candidateSlotSchema = z.object({
  start_time: isoDateTimeSchema,
  end_time: isoDateTimeSchema,
  timezone: z.string().min(1).max(120),
})

export const createNegotiationSchema = z.object({
  host_agent_id: z.string().min(1).max(120),
  guest_agent: agentParticipantSchema,
  title: z.string().min(1).max(300),
  duration_minutes: z.number().int().min(15).max(480),
  timeframe_start: isoDateTimeSchema,
  timeframe_end: isoDateTimeSchema,
  timezone: z.string().min(1).max(120),
  constraints: z.object({
    min_notice_minutes: z.number().int().min(0).max(10080).default(60),
    buffer_before_minutes: z.number().int().min(0).max(240).default(5),
    buffer_after_minutes: z.number().int().min(0).max(240).default(5),
    weekdays_only: z.boolean().default(false),
  }).default({
    min_notice_minutes: 60,
    buffer_before_minutes: 5,
    buffer_after_minutes: 5,
    weekdays_only: false,
  }),
  idempotency_key: z.string().min(8).max(200),
})

export const proposeSlotsSchema = z.object({
  negotiation_id: uuidSchema,
  by_agent_id: z.string().min(1).max(120),
  slots: z.array(candidateSlotSchema).min(1).max(20),
  note: z.string().max(1000).optional(),
})

export const counterSlotsSchema = z.object({
  negotiation_id: uuidSchema,
  by_agent_id: z.string().min(1).max(120),
  slots: z.array(candidateSlotSchema).min(1).max(20),
  note: z.string().max(1000).optional(),
})

export const acceptSlotSchema = z.object({
  negotiation_id: uuidSchema,
  by_agent_id: z.string().min(1).max(120),
  candidate_id: uuidSchema,
})

export const finalizeNegotiationSchema = z.object({
  negotiation_id: uuidSchema,
  candidate_id: uuidSchema,
  lock_ttl_seconds: z.number().int().min(30).max(900).default(180),
  require_fresh_conflict_check: z.boolean().default(true),
})

export const cancelNegotiationSchema = z.object({
  negotiation_id: uuidSchema,
  by_agent_id: z.string().min(1).max(120),
  reason: z.string().max(500).optional(),
})

export type CreateNegotiationInput = z.infer<typeof createNegotiationSchema>
export type ProposeSlotsInput = z.infer<typeof proposeSlotsSchema>
export type CounterSlotsInput = z.infer<typeof counterSlotsSchema>
export type AcceptSlotInput = z.infer<typeof acceptSlotSchema>
export type FinalizeNegotiationInput = z.infer<typeof finalizeNegotiationSchema>
export type CancelNegotiationInput = z.infer<typeof cancelNegotiationSchema>
