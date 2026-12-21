import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_ASSISTANT_MESSAGE_CHARS } from '@/lib/assistant/requestContext'

const scheduleRoute = readFileSync(
  join(process.cwd(), 'app/api/assistant/schedule/route.ts'),
  'utf8',
)
const schedulingSchema = readFileSync(
  join(process.cwd(), 'lib/scheduling/schema.ts'),
  'utf8',
)

describe('AI scheduling quota integration', () => {
  it('does not reuse a caller-controlled key for an uncached upstream call', () => {
    expect(scheduleRoute).toContain("idempotencyKey: upstreamUsageAttemptKey('ai-scheduling-call')")
    expect(scheduleRoute).not.toContain("requestUsageIdempotencyKey(req, 'ai-scheduling')")
    expect(scheduleRoute).toContain("throw new Error('AI_USAGE_ATTEMPT_KEY_COLLISION')")
  })

  it('never writes assistant or model content into server logs', () => {
    expect(scheduleRoute).not.toContain("content.slice(0, 500)")
    expect(scheduleRoute).not.toContain("content.slice(0, 200)")
    expect(scheduleRoute).not.toContain("JSON.stringify(ai).slice")
    expect(scheduleRoute).not.toContain('JSON.stringify(parsed, null, 2)')
    expect(scheduleRoute).toContain("category: 'upstream_response'")
    expect(scheduleRoute).toContain('contentLength:')
  })

  it('bounds and validates all caller-controlled prompt input before quota or upstream work', () => {
    const validationOffset = scheduleRoute.indexOf('scheduleRequestSchema.safeParse')
    const quotaOffset = scheduleRoute.indexOf("reserveWeeklyFeatureUsage(supabase, 'ai_scheduling'")
    expect(validationOffset).toBeGreaterThan(0)
    expect(quotaOffset).toBeGreaterThan(validationOffset)
    expect(scheduleRoute).toContain("role: z.enum(['user', 'assistant'])")
    expect(scheduleRoute).toContain('}).strict()).max(24)')
    // AST-030 raised the document-capable message budget; the route must use
    // that shared finite limit while retaining the request's byte ceiling.
    expect(MAX_ASSISTANT_MESSAGE_CHARS).toBe(64_000)
    expect(scheduleRoute).toContain('message: z.string().trim().min(1).max(MAX_ASSISTANT_MESSAGE_CHARS)')
    expect(scheduleRoute).toContain('session_id: z.string().uuid().optional()')
    expect(scheduleRoute).toContain('MAX_SCHEDULE_BODY_BYTES = 256 * 1024')
    expect(scheduleRoute).toContain("decodedBody = JSON.parse(rawBody || '{}')")
    expect(scheduleRoute).toContain("code: 'SCHEDULE_REQUEST_INVALID'")
    expect(scheduleRoute).toContain('signal: AbortSignal.timeout(75_000)')
  })

  it('bounds prompt content loaded from storage as well as request content', () => {
    expect(scheduleRoute).toContain('.limit(MAX_USER_RULES)')
    expect(scheduleRoute).toContain('MAX_USER_RULE_CHARS = 1_000')
    expect(scheduleRoute).toContain('MAX_USER_RULES_TOTAL_CHARS = 12_000')
    expect(scheduleRoute).toContain('MAX_STORED_HISTORY_ITEM_CHARS = MAX_ASSISTANT_MESSAGE_CHARS')
    expect(scheduleRoute).toContain('MAX_STORED_HISTORY_TOTAL_CHARS = 32_000')
    expect(scheduleRoute).toContain('ragContext.slice(0, MAX_RAG_CONTEXT_CHARS)')
    expect(scheduleRoute).toContain('formatMcpToolCatalog(mcpCatalog).slice(0, MAX_MCP_CATALOG_CHARS)')
  })

  it('keeps the per-request safety batch independent from the subscription plan', () => {
    // The cap is a fixed constant sourced from lib/scheduling/schema.ts (so
    // the Zod validation and this route-level guard can't drift out of sync
    // — see MAX_WORKFLOW_STEPS's own comment for the bug that caused), not
    // derived from the user's plan.
    expect(scheduleRoute).toContain('MAX_EVENTS_PER_REQUEST = MAX_WORKFLOW_STEPS')
    expect(schedulingSchema).toContain('export const MAX_WORKFLOW_STEPS = 50')
    expect(scheduleRoute).toContain("code: 'EVENT_BATCH_LIMIT'")
    expect(scheduleRoute).not.toContain('getMaxEventsPerPrompt')
    expect(scheduleRoute).not.toContain('on your current plan')
  })
})
