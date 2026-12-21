/**
 * Credit tariffs and plan grants (CRD-002, docs/spec/credits.md).
 *
 * The database (`credit_tariffs`, `credit_plan_grants`) is the source of truth
 * for versioned rates; `PROPOSED_TARIFFS_V1` and `PROPOSED_MONTHLY_GRANTS_V1`
 * mirror the version-1 seed so tests can pin the migration and the report can
 * run before the tables are reachable. Plans are keyed by internal billing
 * tier only — display names (Plus = `pro`, Pro = `max`) come from PLAN_CATALOG.
 */

import type { BillingTier } from '@/lib/billing/planCatalog'

export const CREDIT_OPERATION_KINDS = [
  'connected_agent_change',
  'ai_scheduling',
  'youtube_summary',
  'meeting_transcription',
] as const

export type CreditOperationKind = (typeof CREDIT_OPERATION_KINDS)[number]

export type CreditTariffUnit = 'change' | 'request' | 'video_up_to_30_min' | 'started_audio_minute'

export type CreditTariff = {
  operationKind: CreditOperationKind
  version: number
  unit: CreditTariffUnit
  creditsPerUnit: number
  effectiveFrom: string
  effectiveTo: string | null
}

export const PROPOSED_TARIFFS_V1: readonly CreditTariff[] = [
  { operationKind: 'connected_agent_change', version: 1, unit: 'change', creditsPerUnit: 1, effectiveFrom: '2026-11-20T00:00:00Z', effectiveTo: null },
  { operationKind: 'ai_scheduling', version: 1, unit: 'request', creditsPerUnit: 3, effectiveFrom: '2026-11-20T00:00:00Z', effectiveTo: null },
  { operationKind: 'youtube_summary', version: 1, unit: 'video_up_to_30_min', creditsPerUnit: 8, effectiveFrom: '2026-11-20T00:00:00Z', effectiveTo: null },
  { operationKind: 'meeting_transcription', version: 1, unit: 'started_audio_minute', creditsPerUnit: 2, effectiveFrom: '2026-11-20T00:00:00Z', effectiveTo: null },
]

/** Proposed monthly grants by internal tier; team tiers inherit their plan. */
export const PROPOSED_MONTHLY_GRANTS_V1: Readonly<Record<Exclude<BillingTier, 'dev'>, number>> = {
  free: 100,
  pro: 500,
  max: 1200,
  team_pro: 500,
  team_max: 1200,
}

/** The tariff in force for `kind` at `at`; the highest version wins a tie. */
export function selectTariff(
  tariffs: readonly CreditTariff[],
  kind: CreditOperationKind,
  at: Date = new Date(),
): CreditTariff | null {
  const time = at.getTime()
  let best: CreditTariff | null = null
  for (const tariff of tariffs) {
    if (tariff.operationKind !== kind) continue
    if (Date.parse(tariff.effectiveFrom) > time) continue
    if (tariff.effectiveTo && Date.parse(tariff.effectiveTo) <= time) continue
    if (!best || tariff.version > best.version) best = tariff
  }
  return best
}

/** Measured quantity → whole billable units for a tariff's unit. */
export type MeteredQuantity =
  | { kind: 'count'; count: number }
  | { kind: 'audio_seconds'; seconds: number }
  | { kind: 'video_minutes'; minutes: number | null }

export function billableUnits(unit: CreditTariffUnit, quantity: MeteredQuantity): number {
  switch (unit) {
    case 'change':
    case 'request':
      return quantity.kind === 'count' ? Math.max(0, Math.floor(quantity.count)) : 1
    case 'started_audio_minute': {
      const seconds = quantity.kind === 'audio_seconds' ? quantity.seconds : 0
      return seconds > 0 ? Math.ceil(seconds / 60) : 0
    }
    case 'video_up_to_30_min': {
      // One unit per started 30 minutes; the spec quotes longer videos
      // separately, so the shadow meter records the multiple it would quote.
      const minutes = quantity.kind === 'video_minutes' ? quantity.minutes : null
      if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return 1
      return Math.max(1, Math.ceil(minutes / 30))
    }
  }
}

export function creditsFor(tariff: CreditTariff, quantity: MeteredQuantity): { units: number; credits: number } {
  const units = billableUnits(tariff.unit, quantity)
  return { units, credits: units * tariff.creditsPerUnit }
}

export function tariffFromRow(row: Record<string, unknown>): CreditTariff | null {
  const kind = row.operation_kind
  if (typeof kind !== 'string' || !(CREDIT_OPERATION_KINDS as readonly string[]).includes(kind)) return null
  const version = Number(row.version)
  const creditsPerUnit = Number(row.credits_per_unit)
  if (!Number.isInteger(version) || !Number.isInteger(creditsPerUnit) || creditsPerUnit < 0) return null
  return {
    operationKind: kind as CreditOperationKind,
    version,
    unit: row.unit as CreditTariffUnit,
    creditsPerUnit,
    effectiveFrom: String(row.effective_from),
    effectiveTo: row.effective_to ? String(row.effective_to) : null,
  }
}
