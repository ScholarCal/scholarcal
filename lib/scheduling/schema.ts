import { z } from 'zod'
import { EXECUTABLE_WORKFLOW_ACTIONS } from '@/lib/workflows/actions'

/** A real 24-hour clock time: 00:00 to 23:59. "25:00" has the right shape and is not a time. */
const clockTime = () => z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a real time, 00:00 to 23:59')

function isRealCalendarDate(value: string): boolean {
  const parts = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!parts) return false
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** A day that exists, as YYYY-MM-DD. "2026-13-40" and "2026-02-30" have the right shape and are not days. */
const calendarDate = () => z.string().superRefine((value, context) => {
  if (!isRealCalendarDate(value)) {
    context.addIssue({ code: z.ZodIssueCode.invalid_string, validation: 'regex', message: 'must be a real date, YYYY-MM-DD' })
  }
})

const schedulingOptions = {
  addMeet: z.boolean().optional().default(false),
  addZoom: z.boolean().optional().default(false),
  addTeams: z.boolean().optional().default(false),
}

const eventMetadata = {
  location: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  participants: z.array(z.string()).optional().default([]),
  tags: z.array(z.string()).optional().default([]),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).nullable().optional(),
  reminder_minutes: z.array(z.number().int().min(0).max(43_200)).optional().default([]),
  // Omitted means use account defaults; "none" is an explicit opt-out.
  reminder_mode: z.enum(['default', 'none', 'custom']).optional().default('default'),
  reminder_local_times: z.array(clockTime()).optional().default([]),
  all_day: z.boolean().optional().default(false),
  recurrence_rule: z.string().trim().min(1).max(500).nullable().optional(),
  shared_calendar_id: z.string().uuid().nullable().optional().default(null),
  target_providers: z.array(z.enum(['google', 'microsoft', 'caldav'])).max(3).optional().default([]),
  target_calendar_ids: z.array(z.string().uuid()).max(20).optional().default([]),
  meeting_link: z.enum(['google_meet', 'zoom', 'teams']).nullable().optional(),
}

const eventMetadataUpdate = {
  location: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  participants: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).nullable().optional(),
  reminder_minutes: z.array(z.number().int().min(0).max(43_200)).optional(),
  reminder_local_times: z.array(clockTime()).optional(),
  all_day: z.boolean().optional(),
  recurrence_rule: z.string().trim().min(1).max(500).nullable().optional(),
  target_providers: z.array(z.enum(['google', 'microsoft', 'caldav'])).max(3).optional(),
  target_calendar_ids: z.array(z.string().uuid()).max(20).optional(),
  meeting_link: z.enum(['google_meet', 'zoom', 'teams']).nullable().optional(),
}

export const createScheduleIntentSchema = z.object({
  action: z.literal('create'),
  ...schedulingOptions,
  event: z.object({
    id: z.string().uuid().nullable().optional(),
    title: z.string().min(1),
    date: calendarDate(),
    // Optional inclusive final calendar day for multi-day events (trips, a
    // multi-day conference, a work trip). Omitted for single-day events. When
    // present it must be on or after `date`; the server converts the inclusive
    // last day to an exclusive interval end.
    end_date: calendarDate().optional(),
    // Optional so an all-day event (birthday, deadline, single-date reminder)
    // can be expressed without the model inventing clock times.
    start_time: clockTime().optional(),
    end_time: clockTime().optional(),
    ...eventMetadata,
  }).refine(
    (event) => event.all_day === true
      || (typeof event.start_time === 'string' && typeof event.end_time === 'string'),
    { message: 'start_time and end_time are required unless all_day is true' },
  ).refine(
    (event) => typeof event.end_date !== 'string' || event.end_date >= event.date,
    { message: 'end_date must be on or after date' },
  ),
})

export const updateScheduleIntentSchema = z.object({
  action: z.literal('update'),
  ...schedulingOptions,
  event: z.object({
    id: z.string().uuid(),
    title: z.string().min(1).optional(),
    date: calendarDate().optional(),
    end_date: calendarDate().nullable().optional(),
    start_time: clockTime().optional(),
    end_time: clockTime().optional(),
    ...eventMetadataUpdate,
  }).refine((event) => Object.keys(event).some((key) => key !== 'id'), {
    message: 'At least one event field is required for an update',
  }),
})

export const cancelScheduleIntentSchema = z.object({
  action: z.literal('cancel'),
  ...schedulingOptions,
  event: z.object({
    id: z.string().uuid(),
    title: z.string().optional(),
  }),
})

export const scheduleIntentSchema = z.discriminatedUnion('action', [
  createScheduleIntentSchema,
  updateScheduleIntentSchema,
  cancelScheduleIntentSchema,
])

export type ScheduleIntent = z.infer<typeof scheduleIntentSchema>
export type CreateScheduleIntent = z.infer<typeof createScheduleIntentSchema>
export type UpdateScheduleIntent = z.infer<typeof updateScheduleIntentSchema>
export type CancelScheduleIntent = z.infer<typeof cancelScheduleIntentSchema>

export const studyBlocksIntentSchema = z.object({
  action: z.literal('study_blocks'),
  block_count: z.number().int().positive().max(8),
  // Empty is allowed — the assistant route fills subjects from open assignments
  subjects: z.array(z.string().min(1)).max(8),
  duration_minutes: z.number().int().positive().max(240).nullable().optional(),
  time_window: z.enum(['later_today', 'today', 'tonight']).default('later_today'),
})

export type StudyBlocksIntent = z.infer<typeof studyBlocksIntentSchema>

// Study plan intent — parsed from LLM when user describes an assignment/exam with a deadline
export const studyPlanIntentSchema = z.object({
  action: z.literal('study_plan'),
  subject: z.string().min(1),
  due_date_iso: calendarDate(),
  estimated_hours: z.number().positive(),
})

export type StudyPlanIntent = z.infer<typeof studyPlanIntentSchema>

// Email draft intent — LLM-authored draft returned to UI for copy-only; never auto-sent
export const draftEmailIntentSchema = z.object({
  action: z.literal('draft_email'),
  to: z.string().nullable().optional(),
  subject: z.string().min(1),
  body: z.string().min(1),
})

export type DraftEmailIntent = z.infer<typeof draftEmailIntentSchema>

// Send email intent — LLM proposes sending; UI must confirm (never auto-send)
export const sendEmailIntentSchema = z.object({
  action: z.literal('send_email'),
  provider: z.enum(['google', 'microsoft']).optional(),
  to: z.array(z.string().email()).min(1),
  cc: z.array(z.string().email()).optional().default([]),
  bcc: z.array(z.string().email()).optional().default([]),
  subject: z.string().min(1),
  body: z.string().min(1),
})

export type SendEmailIntent = z.infer<typeof sendEmailIntentSchema>

// ── Workflow intent — LLM returns this when a message requires multiple chained actions
// Derived from the executor registry rather than hand-listed. The hand-written
// version accepted seven actions the orchestrator could not run — including
// `study_plan`/`study_blocks`, which are top-level intents and were never valid
// as steps, and `task_*`, which has no implementation anywhere. A step carrying
// one of those passed validation, got planned, got confirmed by the user, and
// only then failed. See lib/workflows/actions.ts.
export const workflowStepSchema = z.object({
  action: z.enum(EXECUTABLE_WORKFLOW_ACTIONS),
  params: z.record(z.unknown()),
  depends_on: z.array(z.number()).optional(),
})

// Single source of truth for the workflow step cap, shared with the route's
// own request-level guard. A legitimate compound request (e.g. a month-long
// trip block plus ~10 named activities within it) needs 11+ steps; this used
// to be hardcoded to 10 in two places that happened to match, which meant
// the route's own "please split into smaller batches" error could never
// fire — Zod rejected the array before that check ever ran, so an
// over-the-cap request silently fell through to a generic, misleading
// fallback instead of a real error. See docs/spec/agent-planning-integrations.md PLN-002.
export const MAX_WORKFLOW_STEPS = 50

export const workflowIntentSchema = z.object({
  action: z.literal('workflow'),
  steps: z.array(workflowStepSchema).min(1).max(MAX_WORKFLOW_STEPS),
})

export type WorkflowStep = z.infer<typeof workflowStepSchema>
export type WorkflowIntent = z.infer<typeof workflowIntentSchema>

export const preferredTimeOfDaySchema = z.enum(['morning', 'afternoon', 'evening', 'night', 'any'])
export type PreferredTimeOfDay = z.infer<typeof preferredTimeOfDaySchema>

// ── Negotiate meeting intent — LLM returns this when user wants to schedule with someone
export const negotiateIntentSchema = z.object({
  action: z.literal('negotiate_meeting'),
  with: z.string().min(1),             // contact name or email
  title: z.string().min(1),
  duration_minutes: z.number().int().positive().max(480).nullable().optional(),
  preferred_dates: z.array(calendarDate()).optional(),
  exact_time: clockTime().nullish(),
  preferred_time_of_day: preferredTimeOfDaySchema.nullable().optional(),
  location: z.string().nullable().optional(),
  conferencing: z.enum(['meet', 'zoom', 'teams']).nullable().optional(),
  urgency: z.enum(['low', 'normal', 'high']).optional().default('normal'),
  message: z.string().nullish().transform(value => value ?? undefined),
})

export type NegotiateIntent = z.infer<typeof negotiateIntentSchema>

// ── Reply email intent — LLM returns this when user wants to reply to an email
export const replyEmailIntentSchema = z.object({
  action: z.literal('reply_email'),
  message_id: z.string().min(1),
  instructions: z.string().optional(),
})

export type ReplyEmailIntent = z.infer<typeof replyEmailIntentSchema>

// ── Web lookup intent — LLM returns this when it needs to open a link the
// user pasted, or search the web for something it doesn't already know
// (e.g. a train schedule), before it can produce a real scheduling intent.
export const webLookupIntentSchema = z.object({
  action: z.literal('web_lookup'),
  query: z.string().min(1),
})

export type WebLookupIntent = z.infer<typeof webLookupIntentSchema>

// ── Answer intent — the assistant answers a question instead of writing to a
// calendar. Every other intent in this file is a calendar or mail mutation, so
// a question that does not lead to scheduling ("when is Avengers: Doomsday
// out?") previously had nowhere to land and fell into the apology branch.
//
// Terminal and non-mutating: it needs no confirmation gate and no risk
// classification, because accepting it changes nothing the user owns.
//
// `sources` is required (possibly empty) rather than optional so that a caller
// forwarding a looked-up fact has to make an explicit decision about
// provenance. A searched fact and a recalled one must not look alike.
export const answerSourceSchema = z.object({
  title: z.string().min(1),
  url: z.string().url(),
})

export const answerIntentSchema = z.object({
  action: z.literal('answer'),
  text: z.string().min(1),
  sources: z.array(answerSourceSchema),
})

export type AnswerSource = z.infer<typeof answerSourceSchema>
export type AnswerIntent = z.infer<typeof answerIntentSchema>

// Returns true when the intent is a fully-specified create event — write immediately.
// Returns false for study_plan, draft_email, update/cancel, or underspecified creates.
export function isDirectWrite(intent: unknown): intent is CreateScheduleIntent {
  if (!intent || typeof intent !== 'object') return false
  const candidate = intent as { action?: unknown; event?: unknown }
  if (candidate.action !== 'create' || !candidate.event || typeof candidate.event !== 'object') return false
  const event = candidate.event as { title?: unknown; date?: unknown; start_time?: unknown; end_time?: unknown; all_day?: unknown }
  if (typeof event.title !== 'string' || event.title.length === 0) return false
  // An all-day create needs no clock times — date + title is fully specified.
  if (event.all_day === true) return typeof event.date === 'string' && event.date.length > 0
  return typeof event.start_time === 'string' && event.start_time.length > 0
    && typeof event.end_time === 'string' && event.end_time.length > 0
}
