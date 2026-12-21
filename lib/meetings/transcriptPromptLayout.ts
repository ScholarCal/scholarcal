/**
 * Message layout for the meeting analysis calls (summary, recommendations,
 * action items) — PERF-012.
 *
 * Each of the three calls used to start with its own system prompt and then the
 * transcript, so the transcript sat behind a different prefix every time and was
 * billed in full three times. OpenAI caches the longest identical prompt prefix
 * (from 1,024 tokens) and bills cached input at a fraction of the normal rate,
 * so the three calls now share one leading prefix:
 *
 *   1. a short static system preamble        (identical for all three)
 *   2. the transcript                         (identical for all three)
 *   3. the task's own instructions, verbatim  (the only part that differs)
 *
 * The first call pays for the transcript; the next two reuse it from the cache.
 * Each artifact still gets its own focused call with its existing prompt and
 * parser — a single combined call was rejected because it trades summary depth
 * for one longer output (the owner's constraint: summaries must not lose
 * information).
 *
 * Rollback: MEETINGS_SHARED_TRANSCRIPT_PREFIX=false restores the old layout
 * (task prompt as the system message, transcript as the user message).
 */

import { createHash } from 'node:crypto'

export const MEETING_ANALYST_PREAMBLE = 'You are a meeting analyst. The next message is the full transcript of a meeting recorded by the app user, who attended it. The message after the transcript is your task: follow its instructions and its output format exactly, using only what the transcript says.'

export const MEETING_TRANSCRIPT_HEADER = 'MEETING TRANSCRIPT:'
export const MEETING_TASK_HEADER = 'TASK (apply it to the transcript above):'

export type MeetingChatMessage = { role: 'system' | 'user'; content: string }

export type MeetingTranscriptTask = {
  /** Set by the three transcript-analysis callers; others keep the plain layout. */
  sharedTranscriptPrefix: true
}

export function sharedTranscriptPrefixEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MEETINGS_SHARED_TRANSCRIPT_PREFIX?.trim().toLowerCase() !== 'false'
}

/**
 * Routes calls that share a transcript to the same cache shard. Derived from the
 * transcript itself so callers need no meeting id, and hashed so no transcript
 * text leaves in a request parameter.
 */
export function meetingTranscriptCacheKey(transcript: string): string {
  return `meeting-transcript:${createHash('sha256').update(transcript).digest('hex').slice(0, 32)}`
}

export function buildMeetingAnalysisMessages(
  taskPrompt: string,
  transcript: string,
  options: { sharedPrefix: boolean },
): MeetingChatMessage[] {
  if (!options.sharedPrefix) {
    return [
      { role: 'system', content: taskPrompt },
      { role: 'user', content: transcript },
    ]
  }
  return [
    { role: 'system', content: MEETING_ANALYST_PREAMBLE },
    { role: 'user', content: `${MEETING_TRANSCRIPT_HEADER}\n\n${transcript}` },
    { role: 'system', content: `${MEETING_TASK_HEADER}\n\n${taskPrompt}` },
  ]
}
