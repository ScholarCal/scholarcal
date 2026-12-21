/**
 * NTF-012: shared shape and one-line summary of POST /api/notifications/test,
 * used by the web settings card and the mobile Settings screen.
 * Pure (no server imports) so the mobile bundle can import it.
 */

export type TestNotificationDeviceResult = {
  subscription_id: string
  channel: 'web_push' | 'mobile_push'
  provider: string | null
  device_label: string | null
  ok: boolean
  reason: string | null
  message: string | null
  disabled: boolean
}

export type TestNotificationResponse = {
  success: boolean
  sent: number
  results: TestNotificationDeviceResult[]
  /** NTF-019: how many notification types each device was sent. */
  notifications?: number
  code?: string
  error?: string
}

const REASON_TEXT: Record<string, string> = {
  APNS_BAD_DEVICE_TOKEN: 'Apple no longer accepts this device token — reopen the app on that device to re-register',
  APNS_UNREGISTERED: 'the app was removed or notifications were turned off on that device',
  APNS_TOKEN_NOT_FOR_TOPIC: 'the token belongs to a different app build',
  APNS_BAD_DEVICE_TOKEN_SANDBOX: 'the token is from a different Apple push environment',
  FCM_UNREGISTERED: 'the app was removed or notifications were turned off on that device',
  FCM_INVALID_TOKEN: 'Google rejected the device token — reopen the app on that device to re-register',
  FCM_SENDER_ID_MISMATCH: 'the token belongs to a different app build',
}

/** Shown after a fully accepted test: where to look when nothing appeared. */
export const TEST_NOT_SEEN_HINT = 'Nothing appeared? Check Notification Center, and that a Focus or Do Not Disturb is not silencing ScholarCal.'

export function deviceName(result: TestNotificationDeviceResult): string {
  if (result.device_label) return result.device_label
  if (result.channel === 'web_push') return 'Browser'
  return result.provider === 'apns' ? 'iPhone/iPad' : 'Android device'
}

export function describeTestNotificationResponse(response: TestNotificationResponse): string {
  if (!response.results?.length) {
    return response.error ?? 'No device is registered for push notifications.'
  }
  const total = response.results.length
  const failures = response.results.filter((result) => !result.ok)
  const what = (response.notifications ?? 1) > 1 ? `${response.notifications} test notifications` : 'Test'
  const head = `${what} sent to ${response.sent} of ${total} device${total === 1 ? '' : 's'}.`
  // NTF-018: the provider accepting a push is not the phone showing it.
  if (!failures.length) return `${head} ${TEST_NOT_SEEN_HINT}`
  const details = failures.map((result) => {
    const why = (result.reason && REASON_TEXT[result.reason]) ?? result.message ?? result.reason ?? 'delivery failed'
    return `${deviceName(result)}: ${why}${result.disabled ? ' (removed)' : ''}`
  })
  return `${head} ${details.join('; ')}.`
}
