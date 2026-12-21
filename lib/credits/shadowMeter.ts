/**
 * Credits shadow meter (CRD-001, phase 1 of docs/spec/credits.md).
 *
 * At each existing entitlement checkpoint, records what the operation WOULD
 * cost in credits — operation kind, origin, credits, tariff version and an
 * idempotency key — plus the measured provider cost where it is cheap to get.
 * It never blocks, holds or charges: the weekly feature_policy limits stay
 * authoritative, and every failure in here is swallowed and logged so a meter
 * problem can never break the request that triggered it.
 *
 * Origin comes from how the request authenticated, never from the client: a
 * ScholarCal agent API key is a connected agent, everything else is the app.
 */

import { createAdminClient } from '@/lib/supabase/admin'
import type { RequestAuthMode } from '@/lib/auth/requestAuth'
import { estimateProviderCostUsd, type ProviderUsage } from './providerCost'
import {
  PROPOSED_TARIFFS_V1,
  creditsFor,
  selectTariff,
  tariffFromRow,
  type CreditOperationKind,
  type CreditTariff,
  type MeteredQuantity,
} from './tariffs'

export type CreditOrigin = 'app' | 'connected_agent'

/** The only input is the server's own auth result; a client flag cannot reach it. */
export function deriveCreditOrigin(authMode: RequestAuthMode | null | undefined): CreditOrigin {
  return authMode === 'api_key' ? 'connected_agent' : 'app'
}

export function creditsShadowMeterEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.CREDITS_SHADOW_METER?.trim().toLowerCase() !== 'false'
}

export type ShadowOperationInput = {
  userId: string
  kind: CreditOperationKind
  origin: CreditOrigin
  /** Stable per operation so retries record once. Scoped per wallet. */
  idempotencyKey: string
  quantity: MeteredQuantity
  agentId?: string | null
  providerUsage?: ProviderUsage | null
  /** Recompute an existing record (per-recording totals) instead of ignoring the repeat. */
  replace?: boolean
  /** Ids and counts only: never titles, attendees, transcripts or prompts. */
  metadata?: Record<string, string | number | boolean | null>
}

export type ShadowMeterResult =
  | { recorded: true; operationId: string | null; credits: number; tariffVersion: number }
  | { recorded: false; reason: 'disabled' | 'no_tariff' | 'error' }

export interface ShadowMeterStore {
  loadTariffs(): Promise<CreditTariff[]>
  record(row: {
    accountId: string
    kind: CreditOperationKind
    origin: CreditOrigin
    idempotencyKey: string
    tariffVersion: number
    agentId: string | null
    units: number
    credits: number
    providerCostUsd: number | null
    providerUsage: ProviderUsage | null
    metadata: Record<string, unknown>
    replace: boolean
  }): Promise<string | null>
}

const TARIFF_CACHE_MS = 5 * 60 * 1000

/** Service-role store. Tariffs are cached; the seed is the fallback if the read fails. */
export class SupabaseShadowMeterStore implements ShadowMeterStore {
  private cache: { at: number; tariffs: CreditTariff[] } | null = null

  constructor(private readonly client: () => any = () => createAdminClient()) {}

  async loadTariffs(): Promise<CreditTariff[]> {
    if (this.cache && Date.now() - this.cache.at < TARIFF_CACHE_MS) return this.cache.tariffs
    const { data, error } = await this.client()
      .from('credit_tariffs')
      .select('operation_kind,version,unit,credits_per_unit,effective_from,effective_to')
    if (error) throw new Error(error.message ?? 'credit_tariffs read failed')
    const tariffs = (data ?? []).map(tariffFromRow).filter(Boolean) as CreditTariff[]
    this.cache = { at: Date.now(), tariffs }
    return tariffs
  }

  async record(row: Parameters<ShadowMeterStore['record']>[0]): Promise<string | null> {
    const { data, error } = await this.client().rpc('record_credit_shadow_operation', {
      p_account_id: row.accountId,
      p_operation_kind: row.kind,
      p_origin: row.origin,
      p_idempotency_key: row.idempotencyKey,
      p_tariff_version: row.tariffVersion,
      p_agent_id: row.agentId,
      p_units: row.units,
      p_credits: row.credits,
      p_provider_cost_usd: row.providerCostUsd,
      p_provider_usage: row.providerUsage ?? {},
      p_metadata: row.metadata,
      p_replace: row.replace,
    })
    if (error) throw new Error(error.message ?? 'record_credit_shadow_operation failed')
    return typeof data === 'string' ? data : null
  }
}

export class CreditsShadowMeter {
  constructor(
    private readonly store: ShadowMeterStore = new SupabaseShadowMeterStore(),
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Never throws. */
  async record(input: ShadowOperationInput): Promise<ShadowMeterResult> {
    if (!creditsShadowMeterEnabled(this.env)) return { recorded: false, reason: 'disabled' }
    try {
      let tariffs: CreditTariff[]
      try {
        tariffs = await this.store.loadTariffs()
      } catch (error) {
        console.warn('[credits.shadow] tariff read failed; using the version-1 seed', errorMessage(error))
        tariffs = [...PROPOSED_TARIFFS_V1]
      }
      const tariff = selectTariff(tariffs, input.kind, this.now())
      if (!tariff) return { recorded: false, reason: 'no_tariff' }
      const { units, credits } = creditsFor(tariff, input.quantity)
      const operationId = await this.store.record({
        accountId: input.userId,
        kind: input.kind,
        origin: input.origin,
        idempotencyKey: input.idempotencyKey.slice(0, 200),
        tariffVersion: tariff.version,
        agentId: input.agentId ?? null,
        units,
        credits,
        providerCostUsd: estimateProviderCostUsd(input.providerUsage, this.env),
        providerUsage: input.providerUsage ?? null,
        metadata: { ...(input.metadata ?? {}), unit: tariff.unit },
        replace: input.replace ?? false,
      })
      return { recorded: true, operationId, credits, tariffVersion: tariff.version }
    } catch (error) {
      console.warn('[credits.shadow] could not record shadow operation', {
        kind: input.kind,
        origin: input.origin,
        error: errorMessage(error),
      })
      return { recorded: false, reason: 'error' }
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

let sharedMeter: CreditsShadowMeter | null = null

/** The process-wide meter used by routes. */
export function creditsShadowMeter(): CreditsShadowMeter {
  sharedMeter ??= new CreditsShadowMeter()
  return sharedMeter
}

/** Fire the shared meter and swallow everything, for call sites in request paths. */
export async function recordCreditShadow(input: ShadowOperationInput): Promise<void> {
  try {
    await creditsShadowMeter().record(input)
  } catch (error) {
    console.warn('[credits.shadow] meter threw', errorMessage(error))
  }
}
