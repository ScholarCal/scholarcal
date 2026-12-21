import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * IOS-011: the recording Live Activity (Lock Screen + Dynamic Island).
 *
 * While a meeting is recording the island shows a red dot and a count-up
 * timer, so an active microphone is never out of sight once the app is left.
 * It carries only the meeting id and times: no title and no transcript text.
 * Everything here is best effort; recording never depends on it.
 */
export type RecordingActivityInput = {
  meetingId: string
  /** Epoch ms when capture began. */
  startedAt: number
  /** Capture ended but the upload did not finish; the timer is frozen. */
  needsAttention: boolean
  /**
   * iOS has taken the microphone because the app left the foreground (locked,
   * backgrounded, on a call). Nothing is being captured; the timer is frozen.
   */
  paused?: boolean
  frozenSeconds?: number
}

type RecordingLike = { meetingId: string; startedAtMs: number }

const plugin = registerPlugin<{
  setRecording(input: Partial<RecordingActivityInput>): Promise<{ shown: boolean }>
}>('NextEvent')

/** What the island should show for the recorder's state; null ends it. */
export function recordingActivityInput(session: RecordingLike | null, finishFailed: boolean, now = Date.now(), paused = false): RecordingActivityInput | null {
  if (!session || !session.meetingId || !Number.isFinite(session.startedAtMs)) return null
  const frozenSeconds = Math.max(0, Math.floor((now - session.startedAtMs) / 1000))
  if (!finishFailed && paused) {
    // The island must never count up while nothing is being captured.
    return { meetingId: session.meetingId, startedAt: session.startedAtMs, needsAttention: false, paused: true, frozenSeconds }
  }
  if (!finishFailed) return { meetingId: session.meetingId, startedAt: session.startedAtMs, needsAttention: false }
  return {
    meetingId: session.meetingId,
    startedAt: session.startedAtMs,
    needsAttention: true,
    frozenSeconds,
  }
}

/** Show, update or (with null) end the activity. Never throws. */
export async function syncRecordingActivity(input: RecordingActivityInput | null): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'ios') return false
  try {
    return (await plugin.setRecording(input ?? {})).shown === true
  } catch {
    // Older app shell without the method, or Live Activities turned off.
    return false
  }
}
