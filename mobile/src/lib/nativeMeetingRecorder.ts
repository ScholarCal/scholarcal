import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { ScholarCalMeetingRecorder, type NativeCaptureResult } from '@scholarcal/capacitor-meeting-recorder'
import { API_ORIGIN } from './api'
import { supabase } from './auth'
import type { CaptureInterruptionHandlers } from './audioRecorder'

/**
 * The iPhone's native meeting recorder, seen from the app (MTG-027).
 *
 * Recording in the web view stopped whenever the phone locked, because WebKit
 * gives up the microphone and suspends JavaScript. The native recorder keeps
 * its own audio session and uploads segments itself, so all the app has to do
 * is start it, keep its access token fresh, and ask it how the uploads went.
 */
export type NativeCapture = {
  startedAtMs: number
  /** Ends capture and waits (bounded) for the uploads. */
  stop(): Promise<NativeCaptureResult>
  /** Another round for segments still held on the device. */
  retryUploads(): Promise<NativeCaptureResult>
  /** Stops and deletes everything held for this meeting. */
  discard(): Promise<void>
}

export type { NativeCaptureResult }

/** Native capture exists only in the iOS app build that ships the plugin. */
export function nativeCaptureAvailable(): boolean {
  return Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('ScholarCalMeetingRecorder')
}

/**
 * A token with a full hour left. The web view may be suspended behind the
 * lock screen for most of a lecture, and supabase-js cannot refresh while it
 * is; starting with a fresh token keeps the first hour of uploads going.
 */
async function freshAccessToken(): Promise<string | null> {
  const refreshed = await supabase.auth.refreshSession().catch(() => null)
  const token = refreshed?.data?.session?.access_token
  if (token) return token
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

export async function startNativeCapture(
  meetingId: string,
  handlers: CaptureInterruptionHandlers = {},
): Promise<NativeCapture> {
  const accessToken = await freshAccessToken()
  if (!accessToken) throw new Error('Your session expired. Please sign in again.')

  const plugin = ScholarCalMeetingRecorder
  const pushToken = (token: string | null | undefined) => {
    if (token) void plugin.updateAccessToken({ accessToken: token }).catch(() => undefined)
  }
  const handles: PluginListenerHandle[] = []
  const auth = supabase.auth.onAuthStateChange((_event, session) => pushToken(session?.access_token))
  const release = () => {
    auth.data.subscription.unsubscribe()
    for (const handle of handles.splice(0)) void handle.remove().catch(() => undefined)
  }

  try {
    handles.push(await plugin.addListener('interruption', ({ interrupted }) => {
      if (interrupted) handlers.onInterrupted?.()
      else handlers.onResumed?.()
    }))
    // Uploads paused on a 401 until a newer token arrives; the app wakes
    // when the phone unlocks and hands one over.
    handles.push(await plugin.addListener('tokenExpired', () => {
      void freshAccessToken().then(pushToken)
    }))
    const { startedAtMs } = await plugin.start({ meetingId, apiOrigin: API_ORIGIN, accessToken, segmentSeconds: 15 })
    let released = false
    const finish = () => {
      if (released) return
      released = true
      release()
    }
    return {
      startedAtMs,
      stop: () => plugin.stop(),
      retryUploads: async () => {
        // A retry is usually the user back online after a while: hand over
        // a token that has not expired in the meantime.
        pushToken(await freshAccessToken())
        return plugin.retryUploads()
      },
      discard: async () => {
        finish()
        await plugin.discard().catch(() => undefined)
      },
    }
  } catch (cause) {
    release()
    throw cause
  }
}
