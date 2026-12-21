/**
 * Settings → Notifications → "Push notifications" row state (NTF-010).
 *
 * Pure so it can be tested under node: native.ts imports Capacitor plugins
 * that do not load there. The inputs are the OS permission
 * (`PushNotifications.checkPermissions().receive`, or 'unavailable' off-device)
 * and the account's `notify_push` setting from `GET /api/settings`.
 */
export type PushPermission = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unavailable'

export type PushSettingState =
  /** Permission or settings not read yet. */
  | 'checking'
  /** Permission granted and notify_push on: nothing to do. */
  | 'on'
  /** Can be enabled from here (may prompt, or permission granted but notify_push off). */
  | 'off'
  /** The OS refused. iOS will not prompt again; the user must use the Settings app. */
  | 'denied'

export function derivePushSettingState(input: {
  permission: PushPermission | null
  notifyPush: boolean | null
}): PushSettingState {
  const { permission, notifyPush } = input
  if (permission === null) return 'checking'
  if (permission === 'denied') return 'denied'
  if (permission === 'granted') {
    if (notifyPush === null) return 'checking'
    return notifyPush ? 'on' : 'off'
  }
  // 'prompt' / 'prompt-with-rationale' / 'unavailable' (web preview): offer
  // Enable; registerNativePush explains the off-device case itself.
  return 'off'
}

/** Normalise any plugin answer into a PushPermission. */
export function toPushPermission(value: unknown): PushPermission {
  return value === 'granted' || value === 'denied' || value === 'prompt' || value === 'prompt-with-rationale' ? value : 'prompt'
}
