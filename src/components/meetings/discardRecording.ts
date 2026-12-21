type DiscardableSession = {
  readonly activeMeetingId: string | null
  dispose(): void
  reset(): void
}

/**
 * Drops a recording the user chose not to save (CMP-001): releases the
 * microphone, cancels the server session best-effort, and returns the local
 * session to idle so the leave-page guard and the companion's wait both end.
 */
export async function discardUnsavedRecording(
  session: DiscardableSession | null,
  cancelServerSession: (meetingId: string) => Promise<unknown>,
): Promise<string | null> {
  if (!session) return null
  const meetingId = session.activeMeetingId
  session.dispose()
  if (meetingId) {
    try { await cancelServerSession(meetingId) } catch { /* The stale-session sweep closes it. */ }
  }
  session.reset()
  return meetingId
}
