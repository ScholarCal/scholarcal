import { z } from 'zod'
import type { A2AMessage } from './scheduleSkill'

export const candidateSlotSchema = z.object({
  start: z.string().datetime(),
  end: z.string().datetime(),
}).refine(
  (slot) => new Date(slot.end).getTime() > new Date(slot.start).getTime(),
  { message: 'Slot end must be after start' },
)

export const scheduleMeetingSchema = z.object({
  skill: z.literal('schedule_meeting'),
  title: z.string().min(1).max(200),
  durationMinutes: z.number().int().min(15).max(480),
  proposedTimes: z.array(candidateSlotSchema).min(1).max(10),
  senderContactEmail: z.string().email().optional(),
  timezone: z.string().min(1).max(100).optional().default('UTC'),
  message: z.string().max(2000).optional(),
})

export const shareAvailabilitySchema = z.object({
  skill: z.literal('share_availability'),
  candidateTimes: z.array(candidateSlotSchema).min(1).max(20),
  timezone: z.string().min(1).max(100).optional().default('UTC'),
})

export const rescheduleSchema = z.object({
  skill: z.literal('reschedule'),
  negotiationId: z.string().uuid(),
  proposedTimes: z.array(candidateSlotSchema).min(1).max(20),
  timezone: z.string().min(1).max(100).optional().default('UTC'),
  message: z.string().max(1000).optional(),
})

export const cancelSchema = z.object({
  skill: z.literal('cancel'),
  negotiationId: z.string().uuid(),
  reason: z.string().max(500).optional(),
})

export const delegateTaskSchema = z.object({
  skill: z.literal('delegate_task'),
  title: z.string().min(1).max(300),
  instructions: z.string().max(4000).optional(),
  dueAt: z.string().datetime().optional(),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
})

const inboundSkillSchema = z.discriminatedUnion('skill', [
  scheduleMeetingSchema,
  shareAvailabilitySchema,
  rescheduleSchema,
  cancelSchema,
  delegateTaskSchema,
])

export type InboundSkillRequest = z.infer<typeof inboundSkillSchema>
export type InboundMeetingProposal = z.infer<typeof scheduleMeetingSchema>

export function parseInboundSkillRequest(message: A2AMessage): InboundSkillRequest | null {
  const data = message.parts?.find((part) => part.kind === 'data')
  if (!data || data.kind !== 'data') return null
  const parsed = inboundSkillSchema.safeParse(data.data)
  return parsed.success ? parsed.data : null
}

export function parseInboundMeetingProposal(message: A2AMessage): InboundMeetingProposal | null {
  const parsed = parseInboundSkillRequest(message)
  return parsed?.skill === 'schedule_meeting' ? parsed : null
}
