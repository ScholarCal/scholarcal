import { z } from 'zod'
import type { ValidatedKey } from '@/lib/auth/apiKey'

export const kind = z.enum(['question', 'bug', 'suggestion', 'account'])
export const status = z.enum(['open', 'in_progress', 'waiting_on_user', 'resolved', 'closed'])
export const priority = z.enum(['low', 'normal', 'high', 'urgent'])
const ref = z.string().regex(/^SC-[A-Z0-9]{6}$/)
const body = z.string().trim().min(1).max(4000)
const fields = {
  kind: kind.optional(),
  status: status.optional(),
  priority: priority.optional(),
  assignee: z.string().trim().min(1).max(60).optional(),
}
export const feedback = z
  .discriminatedUnion('action', [
    z
      .object({
        action: z.literal('create'),
        kind,
        body,
        steps: z.string().trim().min(1).max(1800).optional(),
        email: z.string().email().max(254).optional(),
        route: z
          .string()
          .regex(/^\/[\w/-]*$/)
          .max(180)
          .optional(),
      })
      .strict(),
    z.object({ action: z.literal('reply'), ref, body }).strict(),
    z
      .object({
        action: z.literal('read'),
        ref: ref.optional(),
        queue: z.boolean().optional(),
        ...fields,
        offset: z.number().int().nonnegative().optional(),
      })
      .strict(),
  ])
  .refine((x) => x.action !== 'create' || x.kind !== 'bug' || !!x.steps)

export function safeAnswer(text: string) {
  return !/\b(human|person|contact us|claude|anthropic|openai|chatgpt|gpt-?\d|gemini|codex|hermes)\b|sk-|sc-[0-9a-f]{20}|bearer |https?:\/\/(?!scholarcal\.com\/)|localhost|\/api\/|\/admin|private key|secret[_ ]key/i.test(
    text
  )
}
export const workerCommand = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('list_support_tickets'),
      ...fields,
      offset: z.number().int().nonnegative().optional(),
    })
    .strict(),
  z.object({ action: z.literal('get_support_ticket'), ref }).strict(),
  z.object({ action: z.literal('reply_support_ticket'), ref, body: body.refine(safeAnswer) }).strict(),
  z.object({ action: z.literal('close_support_ticket'), ref }).strict(),
  z.object({ action: z.literal('update_support_ticket'), ref, ...fields }).strict(),
  z
    .object({
      action: z.literal('link_ticket_to_pr'),
      ref,
      github_url: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(pull|issues)\/[1-9]\d*$/),
    })
    .strict(),
])
export const triageResult = z
  .object({ kind, priority, duplicate: ref.nullable(), draft: body.refine(safeAnswer) })
  .strict()

export function workerAllowed(key: ValidatedKey | null, owner: string | undefined, read: boolean) {
  return !!owner && key?.userId === owner && key.scopes.includes(read ? 'agent:read' : 'agent:write')
}
export function validImage(bytes: Buffer, type: string) {
  return (
    bytes.length <= 2097152 &&
    ((type === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') ||
      (type === 'image/jpeg' && bytes.subarray(0, 3).toString('hex') === 'ffd8ff'))
  )
}
