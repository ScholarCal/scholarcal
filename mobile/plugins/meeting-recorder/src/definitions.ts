import type { PluginListenerHandle } from '@capacitor/core'

export type NativeCaptureResult = {
  /** Segments the recorder produced over the whole meeting. */
  segments: number
  /** Segments the server has accepted. */
  uploaded: number
  /** Segments still held on the device, waiting for a retry. */
  failed: number
}

export interface ScholarCalMeetingRecorderPlugin {
  /** Whether native capture exists in this build; false on the web. */
  isAvailable(): Promise<{ available: boolean }>
  /**
   * Starts recording with the app's own audio session, so capture and segment
   * uploads continue while the phone is locked or another app is in front.
   */
  start(options: {
    meetingId: string
    apiOrigin: string
    accessToken: string
    segmentSeconds?: number
  }): Promise<{ startedAtMs: number }>
  /** Flushes the final segment and waits (bounded) for every upload. */
  stop(): Promise<NativeCaptureResult>
  /** Retries segments held after a failed upload. */
  retryUploads(): Promise<NativeCaptureResult>
  /** Stops capture and deletes everything held for this meeting. */
  discard(): Promise<void>
  /** Supabase rotates access tokens hourly; uploads use the newest one. */
  updateAccessToken(options: { accessToken: string }): Promise<void>
  addListener(
    eventName: 'interruption',
    listener: (event: { interrupted: boolean }) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'segmentUploaded',
    listener: (event: { segmentIndex: number }) => void,
  ): Promise<PluginListenerHandle>
  addListener(eventName: 'tokenExpired', listener: () => void): Promise<PluginListenerHandle>
}
