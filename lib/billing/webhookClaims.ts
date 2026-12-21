export type WebhookClaimState = 'processed' | 'busy' | 'retry'

export function existingWebhookClaimState(
  existing: { status: string; updated_at: string },
  nowMs = Date.now(),
  staleAfterMs = 5 * 60_000,
): WebhookClaimState {
  if (existing.status === 'processed') return 'processed'
  if (existing.status !== 'processing') return 'retry'

  const updatedAtMs = new Date(existing.updated_at).getTime()
  if (!Number.isFinite(updatedAtMs) || nowMs - updatedAtMs > staleAfterMs) return 'retry'
  return 'busy'
}
