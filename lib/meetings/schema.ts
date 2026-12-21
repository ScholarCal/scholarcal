import { z } from 'zod'

const isoDateTimeSchema = z.string().datetime()

const emailSchema = z.string().email()
const uuidSchema = z.string().uuid()

export const meetingCaptureSchema = z.object({
  audio: z.boolean().default(true),
  screen: z.boolean().default(false),
  mic_device_id: z.string().min(1).optional(),
  system_audio: z.boolean().optional().default(true),
})

export const meetingConsentSchema = z.object({
  user_confirmed_recording: z.literal(true),
  disclaimer_version: z.string().min(1).max(50),
})

export const meetingParticipantSchema = z.object({
  name: z.string().min(1).max(200),
  email: emailSchema.optional(),
})

export const meetingContextSchema = z.object({
  workspace: z.enum(['personal', 'team']).default('personal'),
  tags: z.array(z.string().min(1).max(50)).max(20).optional().default([]),
})

export const startMeetingSchema = z.object({
  title: z.string().min(1).max(300),
  participants: z.array(meetingParticipantSchema).max(50).optional().default([]),
  source: z.enum(['manual', 'calendar', 'api']).default('manual'),
  require_provider: z.literal(true).optional(),
  meeting_url: z.string().url().max(2000).optional(),
  capture: meetingCaptureSchema,
  context: meetingContextSchema.optional().default({ workspace: 'personal', tags: [] }),
  consent: meetingConsentSchema,
})

export const stopMeetingSchema = z.object({
  finalize: z.boolean().default(true),
  generate_summary: z.boolean().default(true),
  generate_recommendations: z.boolean().default(true),
  // Browser and extension clients may call /process synchronously after all
  // audio uploads finish. This prevents the stop route from launching the same
  // artifact pipeline concurrently.
  client_will_process: z.boolean().default(false),
})

export const summaryGenerateSchema = z.object({
  style: z.enum(['briefing', 'detailed', 'bullet']).default('briefing'),
  max_tokens: z.number().int().min(200).max(4000).optional().default(1200),
  include: z.object({
    decisions: z.boolean().default(true),
    action_items: z.boolean().default(true),
    risks: z.boolean().default(true),
    follow_up_email: z.boolean().default(true),
  }).default({
    decisions: true,
    action_items: true,
    risks: true,
    follow_up_email: true,
  }),
})

export const recommendationsGenerateSchema = z.object({
  mode: z.enum(['live_assist', 'post_meeting']).default('post_meeting'),
  max_items: z.number().int().min(1).max(20).default(8),
  types: z.array(z.enum(['questions', 'search_queries', 'next_actions'])).min(1).max(3)
    .default(['questions', 'search_queries', 'next_actions']),
})

export const gmailDraftSchema = z.object({
  to: z.array(emailSchema).min(1).max(100),
  cc: z.array(emailSchema).max(100).optional().default([]),
  bcc: z.array(emailSchema).max(100).optional().default([]),
  subject: z.string().min(1).max(300),
  body_markdown: z.string().min(1),
  thread_id: z.string().min(1).nullable().optional(),
  context: z.object({
    meeting_id: uuidSchema.optional(),
  }).optional().default({}),
})

export const gmailSendSchema = z.object({
  to: z.array(emailSchema).min(1).max(100),
  cc: z.array(emailSchema).max(100).optional().default([]),
  bcc: z.array(emailSchema).max(100).optional().default([]),
  subject: z.string().min(1).max(300),
  body_markdown: z.string().min(1),
  thread_id: z.string().min(1).nullable().optional(),
  idempotency_key: z.string().min(8).max(200),
  context: z.object({
    meeting_id: uuidSchema.optional(),
  }).optional().default({}),
})

export const gmailReplySchema = z.object({
  thread_id: z.string().min(1),
  reply_to_message_id: z.string().min(1),
  body_markdown: z.string().min(1),
  idempotency_key: z.string().min(8).max(200),
  context: z.object({
    meeting_id: uuidSchema.optional(),
  }).optional().default({}),
})

export const scheduleParticipantSchema = z.object({
  email: emailSchema,
  name: z.string().min(1).max(200).optional(),
})

export const scheduleWithMeetSchema = z.object({
  intent: z.literal('schedule_meeting'),
  participants: z.array(scheduleParticipantSchema).min(1).max(100),
  title: z.string().min(1).max(300),
  timeframe: z.string().min(1).max(100),
  duration_minutes: z.number().int().min(15).max(480),
  timezone: z.string().min(1).max(100),
  location: z.string().nullable().optional(),
  proposal_mode: z.enum(['propose_slots', 'create_direct']).default('propose_slots'),
  slot_count: z.number().int().min(1).max(10).default(3),
  send_email_invite: z.boolean().default(true),
  email_template: z.enum(['friendly_professional', 'concise', 'formal']).default('friendly_professional'),
  require_confirmation: z.boolean().default(true),
})

export const confirmScheduleActionSchema = z.object({
  selected_slot: isoDateTimeSchema,
  send_now: z.boolean().default(true),
})

export type StartMeetingInput = z.infer<typeof startMeetingSchema>
export type StopMeetingInput = z.infer<typeof stopMeetingSchema>
export type SummaryGenerateInput = z.infer<typeof summaryGenerateSchema>
export type RecommendationsGenerateInput = z.infer<typeof recommendationsGenerateSchema>
export type GmailDraftInput = z.infer<typeof gmailDraftSchema>
export type GmailSendInput = z.infer<typeof gmailSendSchema>
export type GmailReplyInput = z.infer<typeof gmailReplySchema>
export type ScheduleWithMeetInput = z.infer<typeof scheduleWithMeetSchema>
export type ConfirmScheduleActionInput = z.infer<typeof confirmScheduleActionSchema>
