import { z } from 'zod'

export const riskSchema = z.enum(['LOW', 'MED', 'HIGH', 'IRREVERSIBLE'])

export const contractTypeSchema = z.enum([
  'inbox.clean',
  'inbox.read',
  'inbox.classify',
  'inbox.archive',
  'inbox.delete',
  'gmail.read',
  'gmail.clean',
  'gmail.send',
  'email.draft',
  'email.draft_reply',
  'email.send',
  'email.reply',
  'task.create',
  'task.schedule_block',
  'calendar.create_event',
  'calendar.update_event',
  'calendar.cancel_event',
])

export const automationStateSchema = z.enum(['draft', 'validated', 'active', 'paused', 'archived'])

export const automationStepSchema = z.object({
  contract: contractTypeSchema,
  risk: riskSchema,
  confirm: z.boolean().default(true),
  depends_on: z.array(z.number().int().min(0)).optional(),
  preconditions: z.array(z.string().min(1)).optional(),
  postconditions: z.array(z.string().min(1)).optional(),
  write_set: z.array(z.string().min(1)).optional(),
  ttl_seconds: z.number().int().min(30).max(86400).optional(),
  payload: z.record(z.unknown()).default({}),
})

export const createAutomationSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  source: z.enum(['template', 'nlp', 'manual']).optional().default('template'),
  trigger_type: z.enum(['manual', 'schedule', 'event']).optional().default('manual'),
  trigger_config: z.record(z.unknown()).optional().default({}),
  workflow_spec: z.object({
    steps: z.array(automationStepSchema).min(1).max(50),
  }),
})

export const validateAutomationSchema = z.object({
  strict: z.boolean().optional().default(true),
})

export const runAutomationSchema = z.object({
  trigger_source: z.string().optional().default('manual'),
  idempotency_key: z.string().min(8).optional(),
  risk_policy: z.enum(['static', 'risk_based']).optional().default('static'),
  contract_ttl_seconds: z.number().int().min(30).max(86400).optional().default(3600),
  input_payload: z.record(z.unknown()).optional().default({}),
})

export const confirmRunStepSchema = z.object({
  action: z.enum(['approve', 'reject']),
  note: z.string().max(500).optional(),
})

export const executeContractSchema = z.object({
  contract: contractTypeSchema,
  run_id: z.string().uuid(),
  step_id: z.string().uuid(),
  user_id: z.string().uuid(),
  risk: riskSchema,
  idempotency_key: z.string().min(8),
  payload: z.record(z.unknown()),
})

export type CreateAutomationInput = z.infer<typeof createAutomationSchema>
export type AutomationStep = z.infer<typeof automationStepSchema>
