import { createHash, randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { estimateProviderCostUsd, type ProviderUsage } from '../providerCost'
import type { CreditOperationKind } from '../tariffs'
import type { MediaGateResult } from '@/lib/billing/mediaEntitlements'

export function creditsLive(userId: string) {
  return process.env.CREDITS_LIVE === 'true' && !!userId &&
    !!process.env.CREDITS_LIVE_USER_IDS?.split(',').some(id => id.trim() === userId)
}

const statuses = {
  INSUFFICIENT_CREDITS: 402, AGENT_SPEND_CAP_REACHED: 402, AGENT_WRITE_FORBIDDEN: 403,
  WALLET_SUSPENDED: 403, QUOTE_EXPIRED: 409, CREDIT_REPLAY: 409, AUDIO_SEGMENT_ATTEMPT_STALE: 409,
  AUDIO_SEGMENT_BUSY: 409,
  CREDIT_UNAVAILABLE: 503, SERIES_NOT_SUPPORTED: 400,
}
export class CreditError extends Error {
  constructor(readonly code: keyof typeof statuses) { super(code) }
  response() {
    return NextResponse.json({ error: this.code, code: this.code }, { status: statuses[this.code] })
  }
}

async function call(name: string, params: Record<string, unknown>) {
  try {
    const { data, error } = await (createAdminClient() as any).rpc(name, params)
    if (error || data == null) {
      const code = error?.message
      throw new CreditError(Object.hasOwn(statuses, code) ? code : 'CREDIT_UNAVAILABLE')
    }
    return data
  } catch (error) {
    if (error instanceof CreditError) throw error
    throw new CreditError('CREDIT_UNAVAILABLE')
  }
}

export async function creditSnapshot(userId: string, keyId?: string) {
  const snapshot = await call('credit_snapshot', { p_account: userId })
  if (!keyId) return snapshot
  const [key] = await call('credit_key_usage', { p_account: userId, p_key: keyId })
  if (!key) throw new CreditError('CREDIT_UNAVAILABLE')
  const { spent, held, cap } = key
  return { ...snapshot, agent: { spent, held, cap } }
}

export function creditUsage(userId: string) {
  return call('credit_usage', { p_account: userId })
}

export function setCreditCap(userId: string, keyId: string, cap: number) {
  return call('credit_set_cap', { p_account: userId, p_key: keyId, p_cap: cap })
}

type Agent = { keyId?: string; write: boolean }
type Input = {
  userId: string
  kind: CreditOperationKind
  key: string
  agent?: Agent
  recording?: string
  seconds?: number
  units?: number
}

export class CreditHold {
  private open = true
  constructor(private userId: string, readonly id: string, readonly max: number, readonly tier: MediaGateResult['tier']) {}

  async settle(usage?: ProviderUsage | null, audio?: { job: string; token: string; text: string }) {
    // Never race an ambiguous settlement with a refund after a transport failure.
    this.open = false
    const settled = await call('credit_finish', {
      p_account: this.userId, p_operation: this.id, p_actual: this.max, p_audio: audio ?? null,
      p_usage: usage ?? {}, p_cost: estimateProviderCostUsd(usage),
    })
    if (!settled) throw new CreditError('QUOTE_EXPIRED')
  }

  handToWorker() { this.open = false }

  async release() {
    if (!this.open) return
    this.open = false
    try {
      await call('credit_finish', { p_account: this.userId, p_operation: this.id, p_actual: null })
    } catch {
      console.warn('[credits] release pending reconciliation', this.id)
    }
  }
}

export async function reserveCredits(input: Input): Promise<CreditHold | null> {
  if (!creditsLive(input.userId)) return null
  if (input.agent && !input.agent.keyId) throw new CreditError('AGENT_WRITE_FORBIDDEN')
  const quote = await call('credit_quote', { p_kind: input.kind, p_units: input.units ?? 1 })
  const result = await call('credit_reserve', {
    p_account: input.userId, p_agent: input.agent?.keyId ?? null, p_write: input.agent?.write ?? false,
    p_key: 'live:' + input.kind + ':' + createHash('sha256').update(input.key).digest('hex'),
    p_quote: quote, p_recording: input.recording ?? null, p_seconds: input.seconds ?? null,
  })
  if (!result.id) throw new CreditError('CREDIT_UNAVAILABLE')
  return new CreditHold(input.userId, result.id, result.max ?? quote.max, result.tier)
}

export function reserveEvent(userId: string, keyId: string | undefined, action: string,
  key?: string | null, series?: unknown, changed = true) {
  if (creditsLive(userId) && series) throw new CreditError('SERIES_NOT_SUPPORTED')
  return reserveCredits({
    userId, agent: { keyId, write: true }, kind: 'connected_agent_change',
    key: action + ':' + (key || randomUUID()), units: changed ? 1 : 0,
  })
}

export function videoGate(tier: MediaGateResult['tier']): MediaGateResult {
  return { ok: true, decision: 'allowed', reasonCode: 'CREDITS', tier,
    queueTier: tier === 'team_max' ? 'max' : tier === 'team_pro' ? 'pro' : tier,
    availableAfter: null, estimatedReadyAt: null }
}
