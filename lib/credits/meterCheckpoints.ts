/**
 * Call-site helpers for the credits shadow meter (CRD-001). Each maps an
 * existing entitlement checkpoint to a shadow operation and returns
 * immediately; recording happens after the response and never throws.
 */

import { randomUUID } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { getOpenAITranscriptionConfig } from '@/lib/voice/stt'
import { recordCreditShadowInBackground, runAfterResponse } from './background'
import { recordCreditShadow, deriveCreditOrigin, type CreditOrigin } from './shadowMeter'
import { usageFromChatCompletion } from './providerCost'
import type { RequestAuthMode } from '@/lib/auth/requestAuth'

/** A connected agent's successful single-event write through the public API. */
export function meterAgentEventChange(input: {
  userId: string
  action: 'create' | 'update' | 'cancel'
  eventId: string | null
  idempotencyKey?: string | null
  occurrenceCount?: number
}): void {
  recordCreditShadowInBackground({
    userId: input.userId,
    kind: 'connected_agent_change',
    // These routes only accept agent API keys.
    origin: deriveCreditOrigin('api_key'),
    idempotencyKey: input.idempotencyKey
      ? `agent-event:${input.action}:${input.idempotencyKey}`
      : `agent-event:${input.action}:${input.eventId ?? 'unknown'}:${randomUUID()}`,
    quantity: { kind: 'count', count: 1 },
    metadata: {
      action: input.action,
      event_id: input.eventId,
      ...(input.occurrenceCount && input.occurrenceCount > 1 ? { occurrence_count: input.occurrenceCount } : {}),
    },
  })
}

/** One completed ScholarCal AI scheduling (or /ask) model call. */
export function meterAiScheduling(input: {
  userId: string
  authMode: RequestAuthMode | null | undefined
  reservationId: string
  surface: 'assistant_schedule' | 'knowledge_ask'
  completion?: unknown
  model?: string | null
}): void {
  recordCreditShadowInBackground({
    userId: input.userId,
    kind: 'ai_scheduling',
    origin: deriveCreditOrigin(input.authMode),
    idempotencyKey: `ai-scheduling:${input.reservationId}`,
    quantity: { kind: 'count', count: 1 },
    providerUsage: input.completion ? usageFromChatCompletion(input.completion, input.model) : null,
    metadata: { surface: input.surface, reservation_id: input.reservationId },
  })
}

/** A saved YouTube summary. */
export function meterYoutubeSummary(input: {
  userId: string
  meetingId: string
  origin: CreditOrigin
  source: 'app' | 'public_api' | 'worker'
  ingestionMethod?: string | null
}): void {
  recordCreditShadowInBackground({
    userId: input.userId,
    kind: 'youtube_summary',
    origin: input.origin,
    idempotencyKey: `youtube-summary:${input.meetingId}`,
    // Video length is not known at save time: recorded as one up-to-30-minute unit.
    quantity: { kind: 'video_minutes', minutes: null },
    metadata: {
      meeting_id: input.meetingId,
      source: input.source,
      ingestion_method: input.ingestionMethod ?? null,
      duration_known: false,
    },
  })
}

/**
 * Meeting transcription, rounded once per recording: every settled chunk
 * recomputes the recording's total from the durable segment jobs, so the
 * record converges on (started minutes of all succeeded audio) × tariff.
 */
export function meterMeetingTranscription(input: {
  userId: string
  meetingId: string
  authMode: RequestAuthMode | null | undefined
}): void {
  const origin = deriveCreditOrigin(input.authMode)
  runAfterResponse(async () => {
    try {
      await recomputeMeetingTranscriptionShadow({ userId: input.userId, meetingId: input.meetingId, origin })
    } catch (error) {
      console.warn('[credits.shadow] meeting transcription recompute failed', {
        meetingId: input.meetingId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
}

export async function recomputeMeetingTranscriptionShadow(
  input: { userId: string; meetingId: string; origin: CreditOrigin },
  client: () => any = () => createAdminClient(),
  record: (operation: Parameters<typeof recordCreditShadow>[0]) => Promise<unknown> = recordCreditShadow,
): Promise<void> {
  const { data, error } = await client()
    .from('meeting_audio_segment_jobs')
    .select('verified_duration_seconds')
    .eq('meeting_id', input.meetingId)
    .eq('user_id', input.userId)
    .eq('status', 'succeeded')
  if (error) throw new Error(error.message ?? 'segment job read failed')
  const rows = (data ?? []) as Array<{ verified_duration_seconds: number | string | null }>
  const seconds = rows.reduce((total, row) => total + (Number(row.verified_duration_seconds) || 0), 0)
  await record({
    userId: input.userId,
    kind: 'meeting_transcription',
    origin: input.origin,
    idempotencyKey: `meeting-transcription:${input.meetingId}`,
    quantity: { kind: 'audio_seconds', seconds },
    providerUsage: {
      provider: 'openai',
      model: getOpenAITranscriptionConfig()?.model ?? 'gpt-4o-mini-transcribe',
      audioSeconds: Math.round(seconds * 1000) / 1000,
    },
    replace: true,
    // `measure` keeps replacements monotonic in the RPC: an older, smaller
    // snapshot that finishes last cannot overwrite a newer total.
    metadata: { meeting_id: input.meetingId, chunks: rows.length, measure: Math.round(seconds * 1000) / 1000 },
  })
}
