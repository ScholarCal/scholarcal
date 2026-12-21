/**
 * Shared shape for "ingest private data, expose only a safe projection of
 * it" — the pattern lib/agent/slotEvaluator.ts's SlotEvaluator already
 * implements for calendar negotiation. Reused wherever an agent, MCP tool
 * result, or A2A payload must never leak more than a peer needs.
 */

export interface RedactionPolicy<TRaw, TSafe> {
  redact(raw: TRaw): TSafe
}

export interface DataScope<TQuery, TSafeResult> {
  query(input: TQuery): TSafeResult
}

export function asRedactionPolicy<TRaw, TSafe>(
  redact: (raw: TRaw) => TSafe,
): RedactionPolicy<TRaw, TSafe> {
  return { redact }
}
