import { z } from 'zod'
import { KNOWLEDGE_SOURCE_TYPES, type KnowledgeSourceType } from './types'

const typesParam = z
  .string()
  .trim()
  .optional()
  .transform((value, ctx) => {
    if (!value) return null
    const types = [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))]
    const invalid = types.filter((type) => !(KNOWLEDGE_SOURCE_TYPES as readonly string[]).includes(type))
    if (invalid.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unknown type(s): ${invalid.join(', ')}. Use ${KNOWLEDGE_SOURCE_TYPES.join(', ')}`,
      })
      return z.NEVER
    }
    return types as KnowledgeSourceType[]
  })

const limitParam = z.coerce.number().int().min(1).max(50).default(10)

export const knowledgeSearchQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(500),
    types: typesParam,
    since: z.string().datetime({ offset: true }).optional(),
    until: z.string().datetime({ offset: true }).optional(),
    limit: limitParam,
  })
  .refine((value) => !value.since || !value.until || new Date(value.since) < new Date(value.until), {
    message: 'since must be before until',
    path: ['until'],
  })

export const knowledgeRelatedQuerySchema = z.object({
  source_type: z.enum(KNOWLEDGE_SOURCE_TYPES),
  source_id: z.string().trim().min(1).max(200),
  types: typesParam,
  limit: limitParam,
})
