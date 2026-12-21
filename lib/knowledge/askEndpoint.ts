import { CreditError, type CreditHold, reserveCredits } from '@/lib/credits/live'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { knowledgeSearchGate } from '@/lib/billing/knowledgeSearchGate'
import {
  reserveWeeklyFeatureUsage,
  upstreamUsageAttemptKey,
  weeklyUsageLimitPayload,
} from '@/lib/billing/weeklyEntitlements'
import { safelyRefundWeeklyFeatureUsage } from '@/lib/billing/weeklyEntitlementsServer'
import { meterAiScheduling } from '@/lib/credits/meterCheckpoints'
import { createAdminClient } from '@/lib/supabase/admin'
import { KnowledgeAsker, type AskInput } from './answer'
import { createEmbeddingProvider } from './embeddings'

/**
 * Shared request handling for POST /api/companion/ask (session auth) and
 * POST /api/public/v1/ask (agent:read API key) — API-014. Each route only
 * authenticates; this decides plan, quota and the answer.
 */

export const askRequestSchema = z
  .object({
    question: z.string().trim().min(1).max(1_000),
    since: z.string().datetime({ offset: true }).optional(),
    until: z.string().datetime({ offset: true }).optional(),
  })
  .refine((value) => !value.since || !value.until || new Date(value.since) < new Date(value.until), {
    message: 'since must be before until',
    path: ['until'],
  })

export type AskAuth = {
  keyId?: string
  userId: string
  /** Client the quota reservation runs on: the user's own (session) or the admin client (API key). */
  reserveDb: unknown
  /** Set only after application-level API-key authentication. */
  trustedUserId?: string
  client: 'companion' | 'public_api'
  /** The incoming request: its origin builds the upgrade link. */
  request: Request
}

/** Model-call budget inside one ask (parse + answer). */
export const ASK_DEADLINE_MS = 40_000
/**
 * Whole-ask limit, below the routes' 60 s maxDuration: if search, embeddings
 * or the database stall, the reservation is still refunded and the client gets
 * an answer instead of a killed function.
 */
export const ASK_HARD_LIMIT_MS = 50_000

export async function parseAskBody(request: Request) {
  const body = await request.json().catch(() => null)
  return askRequestSchema.safeParse(body ?? {})
}

export async function handleKnowledgeAsk(
  auth: AskAuth,
  input: AskInput,
  createAsker: () => Pick<KnowledgeAsker, 'ask'> = () => new KnowledgeAsker({ db: createAdminClient() as any, embedder: createEmbeddingProvider(), deadlineMs: ASK_DEADLINE_MS }),
  hardLimitMs = ASK_HARD_LIMIT_MS,
): Promise<NextResponse> {
  // Asking reads the same index as /search, so it shares the Pro-only gate
  // (PRC-004): same 403 UPGRADE_REQUIRED payload and 503 on a failed lookup.
  const denied = await knowledgeSearchGate(auth.userId, auth.request)
  if (denied) return denied

  let hold: CreditHold | null = null
  let reservationId: string
  try {
    hold = await reserveCredits({
      userId: auth.userId, kind: 'ai_scheduling',
      key: 'ask:' + (auth.request.headers.get('idempotency-key') || crypto.randomUUID()),
      agent: auth.client === 'public_api' ? { keyId: auth.keyId, write: false } : undefined,
    })
    const quota = hold ? { allowed: true as const, reservationId: hold.id, idempotent: false } : await reserveWeeklyFeatureUsage(auth.reserveDb, 'ai_scheduling', {
      // No durable cached answer: every real model attempt owns a fresh reservation.
      idempotencyKey: upstreamUsageAttemptKey('knowledge-ask'),
      metadata: { client: auth.client, feature: 'knowledge_ask' },
      ...(auth.trustedUserId ? { trustedUserId: auth.trustedUserId } : {}),
    })
    if (!quota.allowed) return NextResponse.json(weeklyUsageLimitPayload(quota), { status: 429 })
    if (quota.idempotent || !quota.reservationId) throw new Error('AI_USAGE_ATTEMPT_KEY_COLLISION')
    reservationId = quota.reservationId
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    console.error('[knowledge.ask] quota reservation failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Could not check your AI usage. Please try again.' }, { status: 503 })
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = Symbol('timeout')
  try {
    const outcome = await Promise.race([
      createAsker().ask(auth.userId, input),
      new Promise<typeof timedOut>((resolve) => { timer = setTimeout(() => resolve(timedOut), hardLimitMs) }),
    ])
    if (outcome === timedOut) {
      if (!hold) await safelyRefundWeeklyFeatureUsage(auth.userId, reservationId, 'knowledge_ask_timeout')
      console.error('[knowledge.ask] timed out', { hardLimitMs })
      return NextResponse.json(
        { error: 'Answering took too long. Please try again.', code: 'ASK_TIMEOUT' },
        { status: 504 },
      )
    }
    // Only a validated model answer uses up the call; a meeting list or "no
    // match" gives the reservation back.
    if (outcome.status !== 'answered') {
      if (!hold) await safelyRefundWeeklyFeatureUsage(auth.userId, reservationId, `knowledge_ask_${outcome.status}`)
    } else {
      // CRD-001 shadow meter; the public API is a connected agent key.
      if (hold) await hold.settle()
      else meterAiScheduling({
        userId: auth.userId,
        authMode: auth.client === 'public_api' ? 'api_key' : 'bearer',
        reservationId,
        surface: 'knowledge_ask',
      })
    }
    return NextResponse.json({ success: true, ...outcome.response })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    if (!hold) await safelyRefundWeeklyFeatureUsage(auth.userId, reservationId, 'knowledge_ask_failed')
    console.error('[knowledge.ask] failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Could not answer from your meetings right now. Please try again.' }, { status: 500 })
  } finally {
    clearTimeout(timer)
    await hold?.release()
  }
}
