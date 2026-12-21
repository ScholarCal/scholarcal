import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  CreditsShadowMeter,
  creditsShadowMeterEnabled,
  deriveCreditOrigin,
  recordCreditShadow,
  type ShadowMeterStore,
} from './shadowMeter'
import { runAfterResponse } from './background'
import {
  PROPOSED_MONTHLY_GRANTS_V1,
  PROPOSED_TARIFFS_V1,
  billableUnits,
  creditsFor,
  selectTariff,
  type CreditTariff,
} from './tariffs'
import { estimateProviderCostUsd, usageFromChatCompletion } from './providerCost'
import { buildShadowReport, grantResolverFromRows } from './shadowReport'
import { agentCancelChangesEvent, agentUpdateChangesEvent, agentUpdateRaced } from './agentEventChange'
import { recomputeMeetingTranscriptionShadow } from './meterCheckpoints'

const MIGRATION = readFileSync(join(process.cwd(), 'supabase/migrations/20261120130000_credits_shadow_meter.sql'), 'utf8')

/** In-memory stand-in for the record_credit_shadow_operation RPC. */
class MemoryStore implements ShadowMeterStore {
  rows = new Map<string, Record<string, unknown>>()
  tariffs: CreditTariff[] = [...PROPOSED_TARIFFS_V1]
  failLoad = false
  failRecord = false
  async loadTariffs() {
    if (this.failLoad) throw new Error('tariff read failed')
    return this.tariffs
  }
  async record(row: Parameters<ShadowMeterStore['record']>[0]) {
    if (this.failRecord) throw new Error('rpc failed')
    const key = `${row.accountId}|${row.idempotencyKey}`
    if (!this.rows.has(key) || row.replace) this.rows.set(key, { ...row })
    return `op-${key}`
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('credit tariffs (CRD-002)', () => {
  it('TC-CRD-01: selects the active tariff by effective range, highest version winning', () => {
    const tariffs: CreditTariff[] = [
      { operationKind: 'ai_scheduling', version: 1, unit: 'request', creditsPerUnit: 3, effectiveFrom: '2026-11-20T00:00:00Z', effectiveTo: '2027-01-01T00:00:00Z' },
      { operationKind: 'ai_scheduling', version: 2, unit: 'request', creditsPerUnit: 4, effectiveFrom: '2027-01-01T00:00:00Z', effectiveTo: null },
      { operationKind: 'youtube_summary', version: 1, unit: 'video_up_to_30_min', creditsPerUnit: 8, effectiveFrom: '2026-11-20T00:00:00Z', effectiveTo: null },
    ]
    expect(selectTariff(tariffs, 'ai_scheduling', new Date('2026-12-15T00:00:00Z'))?.version).toBe(1)
    expect(selectTariff(tariffs, 'ai_scheduling', new Date('2027-01-01T00:00:00Z'))?.version).toBe(2)
    expect(selectTariff(tariffs, 'ai_scheduling', new Date('2026-11-01T00:00:00Z'))).toBeNull()
    expect(selectTariff(tariffs, 'meeting_transcription', new Date('2026-12-15T00:00:00Z'))).toBeNull()
  })

  it('TC-CRD-02: proposed rates — agent change 1, AI scheduling 3, video ≤30 min 8, transcription 2 per started minute', () => {
    const at = new Date('2026-12-01T00:00:00Z')
    const price = (kind: CreditTariff['operationKind'], quantity: Parameters<typeof creditsFor>[1]) =>
      creditsFor(selectTariff(PROPOSED_TARIFFS_V1, kind, at)!, quantity).credits
    expect(price('connected_agent_change', { kind: 'count', count: 1 })).toBe(1)
    expect(price('ai_scheduling', { kind: 'count', count: 1 })).toBe(3)
    expect(price('youtube_summary', { kind: 'video_minutes', minutes: 30 })).toBe(8)
    expect(price('youtube_summary', { kind: 'video_minutes', minutes: 31 })).toBe(16)
    expect(price('youtube_summary', { kind: 'video_minutes', minutes: null })).toBe(8)
    // 30 min meeting = 60 credits (spec example); a started minute rounds up once per recording.
    expect(price('meeting_transcription', { kind: 'audio_seconds', seconds: 1800 })).toBe(60)
    expect(price('meeting_transcription', { kind: 'audio_seconds', seconds: 1801 })).toBe(62)
    expect(billableUnits('started_audio_minute', { kind: 'audio_seconds', seconds: 0 })).toBe(0)
  })

  it('TC-CRD-03: the migration seeds exactly the TS tariffs and grants by internal tier key', () => {
    for (const tariff of PROPOSED_TARIFFS_V1) {
      expect(MIGRATION).toMatch(new RegExp(`\\('${tariff.operationKind}',\\s+${tariff.version},\\s+'${tariff.unit}',\\s+${tariff.creditsPerUnit},`))
    }
    expect(PROPOSED_MONTHLY_GRANTS_V1).toEqual({ free: 100, pro: 500, max: 1200, team_pro: 500, team_max: 1200 })
    for (const [tier, credits] of Object.entries(PROPOSED_MONTHLY_GRANTS_V1)) {
      expect(MIGRATION).toMatch(new RegExp(`\\('${tier}',\\s+1,\\s+${credits},`))
    }
    // Display names never enter the data model.
    expect(MIGRATION).not.toMatch(/'(Plus|Pro|Max)'/)
  })
})

describe('credits shadow meter (CRD-001)', () => {
  it('TC-CRD-04: derives origin from the server auth mode only', () => {
    expect(deriveCreditOrigin('api_key')).toBe('connected_agent')
    expect(deriveCreditOrigin('cookie')).toBe('app')
    expect(deriveCreditOrigin('bearer')).toBe('app')
    expect(deriveCreditOrigin(undefined)).toBe('app')
    // A client-supplied string is not an auth mode and cannot select agent pricing.
    expect(deriveCreditOrigin('connected_agent' as never)).toBe('app')
  })

  it('TC-CRD-05: records once per idempotency key, with credits and tariff version', async () => {
    const store = new MemoryStore()
    const meter = new CreditsShadowMeter(store, {}, () => new Date('2026-12-01T00:00:00Z'))
    const input = { userId: 'u1', kind: 'ai_scheduling' as const, origin: 'app' as const, idempotencyKey: 'ai-scheduling:r1', quantity: { kind: 'count' as const, count: 1 } }
    const first = await meter.record(input)
    const second = await meter.record({ ...input, quantity: { kind: 'count', count: 5 } })
    expect(first).toMatchObject({ recorded: true, credits: 3, tariffVersion: 1 })
    expect(second).toMatchObject({ recorded: true })
    expect(store.rows.size).toBe(1)
    expect(store.rows.get('u1|ai-scheduling:r1')).toMatchObject({ credits: 3, units: 1, kind: 'ai_scheduling', origin: 'app' })
  })

  it('TC-CRD-06: replace recomputes a per-recording total instead of adding a row', async () => {
    const store = new MemoryStore()
    const meter = new CreditsShadowMeter(store, {}, () => new Date('2026-12-01T00:00:00Z'))
    const base = { userId: 'u1', kind: 'meeting_transcription' as const, origin: 'app' as const, idempotencyKey: 'meeting-transcription:m1', replace: true }
    await meter.record({ ...base, quantity: { kind: 'audio_seconds', seconds: 60 } })
    await meter.record({ ...base, quantity: { kind: 'audio_seconds', seconds: 125 } })
    expect(store.rows.size).toBe(1)
    expect(store.rows.get('u1|meeting-transcription:m1')).toMatchObject({ units: 3, credits: 6 })
  })

  it('TC-CRD-07: never throws or blocks — store failures, tariff failures and the kill switch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = new MemoryStore()
    store.failRecord = true
    const meter = new CreditsShadowMeter(store, {}, () => new Date('2026-12-01T00:00:00Z'))
    const input = { userId: 'u1', kind: 'connected_agent_change' as const, origin: 'connected_agent' as const, idempotencyKey: 'k', quantity: { kind: 'count' as const, count: 1 } }
    await expect(meter.record(input)).resolves.toEqual({ recorded: false, reason: 'error' })

    const seedStore = new MemoryStore()
    seedStore.failLoad = true
    await expect(new CreditsShadowMeter(seedStore, {}, () => new Date('2026-12-01T00:00:00Z')).record(input))
      .resolves.toMatchObject({ recorded: true, credits: 1 })

    await expect(new CreditsShadowMeter(new MemoryStore(), { CREDITS_SHADOW_METER: 'false' }).record(input))
      .resolves.toEqual({ recorded: false, reason: 'disabled' })
    expect(creditsShadowMeterEnabled({})).toBe(true)

    // The shared helper swallows everything, including a missing service-role env.
    await expect(recordCreditShadow(input)).resolves.toBeUndefined()
    await expect(recomputeMeetingTranscriptionShadow({ userId: 'u1', meetingId: 'm1', origin: 'app' }, () => { throw new Error('no admin') }))
      .rejects.toThrow('no admin')
    expect(() => runAfterResponse(async () => { throw new Error('boom') })).not.toThrow()
    expect(warn).toHaveBeenCalled()
  })

  it('TC-CRD-08: per-recording transcription sums settled chunk seconds', async () => {
    const recorded: unknown[] = []
    const store = new MemoryStore()
    const meter = new CreditsShadowMeter(store, {}, () => new Date('2026-12-01T00:00:00Z'))
    const chunks = [{ verified_duration_seconds: '60.000' }, { verified_duration_seconds: 59.5 }]
    const query: any = { select: () => query, eq: () => query, then: (resolve: any) => Promise.resolve({ data: chunks, error: null }).then(resolve) }
    await recomputeMeetingTranscriptionShadow(
      { userId: 'u1', meetingId: 'm1', origin: 'app' },
      () => ({ from: () => query }),
      (operation) => meter.record(operation),
    )
    recorded.push(...store.rows.values())
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({ idempotencyKey: 'meeting-transcription:m1', units: 2, credits: 4, replace: true })
  })
})

describe('provider cost (CRD-003)', () => {
  it('TC-CRD-09: prices tokens (with cached input) and audio seconds; unknown models are null', () => {
    const usage = usageFromChatCompletion({
      model: 'gpt-4o-mini-2024-07-18',
      usage: { prompt_tokens: 10_000, completion_tokens: 1_000, prompt_tokens_details: { cached_tokens: 4_000 } },
    })
    expect(usage).toEqual({ provider: 'openai', model: 'gpt-4o-mini-2024-07-18', inputTokens: 10_000, cachedInputTokens: 4_000, outputTokens: 1_000 })
    // 6k × 0.15 + 4k × 0.075 + 1k × 0.6 per 1M = 0.0018
    expect(estimateProviderCostUsd(usage, {})).toBeCloseTo(0.0018, 6)
    expect(estimateProviderCostUsd({ model: 'gpt-4o-mini-transcribe', audioSeconds: 600 }, {})).toBeCloseTo(0.03, 6)
    expect(estimateProviderCostUsd({ model: 'gpt-5.6-luna', inputTokens: 1000, outputTokens: 10 }, {})).toBeNull()
    expect(estimateProviderCostUsd({ model: 'gpt-5.6-luna', inputTokens: 1_000_000, outputTokens: 0 }, {
      CREDITS_MODEL_PRICES_JSON: '{"gpt-5.6-luna":{"inputPerMTok":2,"outputPerMTok":8}}',
    })).toBe(2)
    expect(usageFromChatCompletion({ choices: [] })).toBeNull()
  })
})

describe('shadow report (CRD-004)', () => {
  it('TC-CRD-10: aggregates per operation, per account-month against grants, and per-tier margin', () => {
    const report = buildShadowReport([
      { account_id: 'a', operation_kind: 'meeting_transcription', origin: 'app', actual_credits: 90, provider_cost_usd: '0.135', created_at: '2026-12-02T00:00:00Z' },
      { account_id: 'a', operation_kind: 'ai_scheduling', origin: 'app', actual_credits: 15, provider_cost_usd: null, created_at: '2026-12-03T00:00:00Z' },
      { account_id: 'b', operation_kind: 'connected_agent_change', origin: 'connected_agent', actual_credits: 1, provider_cost_usd: null, created_at: '2026-12-03T00:00:00Z' },
    ], (id) => (id === 'a' ? 'free' : 'pro'))
    expect(report.operations).toHaveLength(3)
    const a = report.userMonths.find((item) => item.accountId === 'a')!
    expect(a).toMatchObject({ month: '2026-12', credits: 105, grant: 100, exhausted: true, percentOfGrant: 105 })
    const pro = report.tiers.find((tier) => tier.tier === 'pro')!
    expect(pro).toMatchObject({ userMonths: 1, monthlyPriceUsd: 3.99, avgMarginUsd: 3.99, exhaustedUserMonths: 0 })
  })
})

describe('shadow report grants and no-op writes (Devin review)', () => {
  it('TC-CRD-12: resolves the grant in force per month; scheduled versions wait for their date', () => {
    const grantFor = grantResolverFromRows([
      { billing_tier: 'free', version: 1, monthly_credits: 100, effective_from: '2026-11-20T00:00:00Z', effective_to: null },
      { billing_tier: 'free', version: 2, monthly_credits: 200, effective_from: '2027-01-01T00:00:00Z', effective_to: null },
    ])
    expect(grantFor('free', '2026-12')).toBe(100)
    expect(grantFor('free', '2027-01')).toBe(200)
    expect(grantFor('pro', '2026-12')).toBeNull()
    const report = buildShadowReport([
      { account_id: 'a', operation_kind: 'ai_scheduling', origin: 'app', actual_credits: 150, provider_cost_usd: null, created_at: '2026-12-10T00:00:00Z' },
      { account_id: 'a', operation_kind: 'ai_scheduling', origin: 'app', actual_credits: 150, provider_cost_usd: null, created_at: '2027-01-10T00:00:00Z' },
      { account_id: 'b', operation_kind: 'ai_scheduling', origin: 'app', actual_credits: 100, provider_cost_usd: null, created_at: '2026-12-10T00:00:00Z' },
    ], () => 'free', grantFor)
    const month = (id: string, m: string) => report.userMonths.find((item) => item.accountId === id && item.month === m)!
    expect(month('a', '2026-12')).toMatchObject({ grant: 100, exhausted: true })
    expect(month('a', '2027-01')).toMatchObject({ grant: 200, exhausted: false })
    // Spending exactly the grant leaves nothing: flagged.
    expect(month('b', '2026-12')).toMatchObject({ grant: 100, exhausted: true })
  })

  it('TC-CRD-14: the seeded grants apply from the rollout month', () => {
    const rows = [...MIGRATION.matchAll(/\('(\w+)',\s+(\d+),\s+(\d+),\s+'([^']+)'\)/g)].map((match) => ({
      billing_tier: match[1],
      version: Number(match[2]),
      monthly_credits: Number(match[3]),
      effective_from: match[4],
      effective_to: null,
    }))
    expect(rows).toHaveLength(5)
    const grantFor = grantResolverFromRows(rows)
    expect(grantFor('free', '2026-11')).toBe(100)
    expect(grantFor('pro', '2026-11')).toBe(500)
    expect(grantFor('max', '2026-11')).toBe(1200)
  })

  it('TC-CRD-13: unchanged updates and repeat cancels are not connected-agent changes', () => {
    const event = { title: 'Lunch', start_time: '2026-12-01T17:00:00+00:00', end_time: '2026-12-01T18:00:00+00:00', color: '#ABCDEF', shared_calendar_id: null, status: 'confirmed' }
    expect(agentUpdateChangesEvent(event, { title: 'Lunch' })).toBe(false)
    expect(agentUpdateChangesEvent(event, { start_time: '2026-12-01T17:00:00.000Z', color: '#abcdef' })).toBe(false)
    expect(agentUpdateChangesEvent(event, {}, null)).toBe(false)
    expect(agentUpdateChangesEvent(event, { title: 'Dinner' })).toBe(true)
    expect(agentUpdateChangesEvent(event, { end_time: '2026-12-01T18:30:00Z' })).toBe(true)
    expect(agentUpdateChangesEvent(event, {}, '7915ed80-c75e-489f-8abc-c3884995ce1f')).toBe(true)
    // A write that interleaved between our read and the delegated update is counted.
    expect(agentUpdateRaced(4, 5)).toBe(false)
    expect(agentUpdateRaced(4, 6)).toBe(true)
    expect(agentUpdateRaced(undefined, 6)).toBe(false)
    expect(agentCancelChangesEvent(event)).toBe(true)
    expect(agentCancelChangesEvent({ ...event, status: 'canceled' })).toBe(false)
  })
})

describe('credits migration shape (CRD-001)', () => {
  it('TC-CRD-11: server-only tables with RLS, integer nonnegative credits and the specced uniqueness', () => {
    for (const table of ['credit_wallets', 'credit_tariffs', 'credit_plan_grants', 'credit_grants', 'credit_operations', 'credit_allocations', 'credit_ledger']) {
      expect(MIGRATION).toContain(`CREATE TABLE IF NOT EXISTS public.${table} (`)
      expect(MIGRATION).toContain(`'${table}'`)
    }
    expect(MIGRATION).toContain("EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table)")
    expect(MIGRATION).toContain("EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', v_table)")
    expect(MIGRATION).not.toMatch(/CREATE POLICY/i)
    expect(MIGRATION).not.toMatch(/GRANT [A-Z, ]+ ON [^;]* TO [^;]*(anon|authenticated|PUBLIC)/i)
    expect(MIGRATION).toContain("EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table)")
    expect(MIGRATION).toContain("coalesce((excluded.metadata ->> 'measure')::numeric, excluded.units)")
    expect(MIGRATION).toContain('CONSTRAINT credit_wallets_account_id_key UNIQUE (account_id)')
    expect(MIGRATION).toContain('CONSTRAINT credit_grants_source_ref_key UNIQUE (source_ref)')
    expect(MIGRATION).toContain('CONSTRAINT credit_operations_wallet_idempotency_key UNIQUE (wallet_id, idempotency_key)')
    expect(MIGRATION).toContain('CONSTRAINT credit_allocations_operation_grant_key UNIQUE (operation_id, grant_id)')
    expect(MIGRATION).toContain('CONSTRAINT credit_ledger_event_key_key UNIQUE (event_key)')
    expect(MIGRATION).toContain('available_credits integer NOT NULL CHECK (available_credits >= 0)')
    expect(MIGRATION).toContain('CONSTRAINT credit_grants_balance_check CHECK (available_credits + held_credits <= issued_credits)')
    expect(MIGRATION).toContain("RAISE EXCEPTION 'credit_ledger is append-only'")
    expect(MIGRATION).toMatch(/GRANT EXECUTE ON FUNCTION public\.record_credit_shadow_operation\([^)]*\) TO service_role;/)
    expect(MIGRATION).not.toContain('CREATE TABLE IF NOT EXISTS public.credit_topups')
  })
})
