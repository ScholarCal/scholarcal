import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { knowledgeSearchGate } from '@/lib/billing/knowledgeSearchGate'
import { reserveWeeklyFeatureUsage, upstreamUsageAttemptKey } from '@/lib/billing/weeklyEntitlements'
import { safelyRefundWeeklyFeatureUsage } from '@/lib/billing/weeklyEntitlementsServer'
import { prepKind, type PrepEvent } from '@/lib/companion/prepCards'
import { PrepTimeoutError, prepareCards } from '@/lib/companion/prepService'
import { createEmbeddingProvider } from '@/lib/knowledge/embeddings'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const list = z.string().max(600).optional().transform((value) => value ? value.split(',').map((item) => item.trim()).filter(Boolean).slice(0, 10) : [])
const querySchema = z.object({
  event_id: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(300),
  start: z.string().datetime({ offset: true }),
  course: z.string().trim().max(120).optional(),
  attendees: list,
  tags: list,
  conference: z.enum(['1', '0']).optional(),
  have: z.string().regex(/^[\w-]{1,64}$/).optional(),
})

const headers = { 'Cache-Control': 'private, no-store' }

/**
 * GET /api/companion/prep (CMP-010): 2–4 cited flashcards for an upcoming
 * exam, meeting or class from the owner's notes. Session auth; Pro and dev
 * only (the knowledge-search gate, PRC-004). One ai_scheduling unit is
 * reserved only when the model is actually called, and refunded when it
 * produced no usable cards.
 */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers })
  const params = Object.fromEntries(new URL(request.url).searchParams)
  const parsed = querySchema.safeParse(params)
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed' }, { status: 400, headers })

  const denied = await knowledgeSearchGate(auth.user.id, request)
  if (denied) return denied

  const input = parsed.data
  const event: PrepEvent = {
    id: input.event_id, title: input.title, start_time: input.start,
    course_context_code: input.course ?? null, attendees: input.attendees, tags: input.tags,
    conference_link: input.conference === '1' ? 'yes' : null,
  }
  const kind = prepKind(event)
  if (!kind) return NextResponse.json({ status: 'no_notes', hash: null, cards: [] }, { headers })

  let reservationId: string | null = null
  try {
    const result = await prepareCards(auth.user.id, event, kind, input.have ?? null, {
      db: createAdminClient(),
      embedder: createEmbeddingProvider(),
      reserve: async () => {
        const quota = await reserveWeeklyFeatureUsage(auth.supabase, 'ai_scheduling', {
          idempotencyKey: upstreamUsageAttemptKey('companion-prep'),
          metadata: { client: 'companion', feature: 'companion_prep' },
        })
        if (!quota.allowed) return false
        reservationId = quota.reservationId ?? null
        return true
      },
      refund: async (reason) => {
        if (reservationId) await safelyRefundWeeklyFeatureUsage(auth.user.id, reservationId, reason)
      },
    })
    if (result.status === 'quota') {
      return NextResponse.json({ status: 'quota', error: "You've used this week's AI questions.", code: 'USAGE_LIMIT_REACHED' }, { status: 429, headers })
    }
    return NextResponse.json({ ...result, cards: result.status === 'cards' ? result.cards : [], kind }, { headers })
  } catch (error) {
    console.error('[companion.prep] failed', error instanceof Error ? error.message : error)
    if (error instanceof PrepTimeoutError) {
      return NextResponse.json({ error: 'Preparing cards took too long. Try again shortly.', code: 'PREP_TIMEOUT' }, { status: 504, headers })
    }
    return NextResponse.json({ error: 'Could not prepare cards right now.' }, { status: 503, headers })
  }
}
