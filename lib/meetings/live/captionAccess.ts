import type { BillingTier } from '@/lib/billing/gates'

/**
 * MTG-012: realtime ElevenLabs captions are a paid feature. Free accounts keep
 * the chunked transcription path and the polled live transcript panel.
 */
export const REALTIME_CAPTION_TIERS: readonly BillingTier[] = ['pro', 'max', 'team_pro', 'team_max', 'dev']

export function hasRealtimeCaptions(tier: BillingTier): boolean {
  return REALTIME_CAPTION_TIERS.includes(tier)
}

export type CaptionTokenResult =
  | { kind: 'token'; token: string }
  /** The account's plan does not include realtime captions: never open the socket. */
  | { kind: 'upgrade_required' }
  /** Temporarily unavailable (not configured, vendor error, network). */
  | { kind: 'unavailable' }

export async function requestCaptionToken(
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<CaptionTokenResult> {
  try {
    const res = await fetchImpl('/api/meetings/transcribe-token', { method: 'POST', signal })
    if (res.status === 403) {
      const body = await res.json().catch(() => null) as { code?: string } | null
      if (body?.code === 'UPGRADE_REQUIRED') return { kind: 'upgrade_required' }
      return { kind: 'unavailable' }
    }
    if (!res.ok) return { kind: 'unavailable' }
    const token = (await res.json().catch(() => null) as { token?: unknown } | null)?.token
    return typeof token === 'string' && token ? { kind: 'token', token } : { kind: 'unavailable' }
  } catch {
    return { kind: 'unavailable' }
  }
}
