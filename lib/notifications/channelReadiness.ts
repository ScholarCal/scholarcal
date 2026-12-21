/**
 * Whether each notification channel would actually deliver for a user, and if
 * not, the one thing that would fix it.
 *
 * The reminder pipeline was "working" for weeks while delivering nothing:
 * every toggle looked functional, but push had no registered device, SMS had
 * no verified phone, email had no connected mailbox — and nothing anywhere
 * said so. Enabled and deliverable are different facts, and every silent
 * reminder failure so far has lived in the gap between them.
 *
 * This module is the single authority on that gap. The settings page, the
 * event modal, and any future surface ask it the same question and show the
 * same answer; none of them re-derive readiness locally (SRP — adding a
 * channel means extending this file and the dispatcher, not every screen).
 *
 * Pure: all inputs are passed in, so the rules are testable without a
 * database. The route adapter below the pure core does the gathering.
 */

import { canSendSms, evaluateSmsConsent, SMS_BLOCK_MESSAGES } from './smsConsent'
import type { NotificationChannel } from './channelPolicy'

export type ChannelReadiness = {
  channel: NotificationChannel
  /** The user's settings toggle. */
  enabled: boolean
  /** Whether a job on this channel would actually reach the user right now. */
  deliverable: boolean
  /** Action the user can take when not deliverable; null when nothing is missing. */
  missing: string | null
}

export type ChannelReadinessInput = {
  settings: {
    notify_in_app?: boolean | null
    notify_push?: boolean | null
    notify_email?: boolean | null
    notify_sms?: boolean | null
    phone_number?: string | null
    phone_verified_at?: string | null
    sms_opt_out_at?: string | null
  } | null
  /** Enabled rows in notification_subscriptions. */
  pushSubscriptions: Array<{ channel: 'web_push' | 'mobile_push'; enabled?: boolean | null; provider?: string | null }>
  /** Whether a mail-capable Google/Microsoft connection exists. */
  emailProviderConnected: boolean
  /** Server-side key material presence — a device can't fix a missing key. */
  serverConfig?: {
    apnsConfigured?: boolean
    fcmConfigured?: boolean
    webPushConfigured?: boolean
    smsConfigured?: boolean
  }
}

export function computeChannelReadiness(input: ChannelReadinessInput): ChannelReadiness[] {
  const settings = input.settings ?? {}
  const notificationsEnabled = settings.notify_in_app !== false
  const activeSubscriptions = input.pushSubscriptions.filter((row) => row.enabled !== false)
  const webPushConfigured = input.serverConfig?.webPushConfigured ?? true
  const smsConfigured = input.serverConfig?.smsConfigured ?? true

  const configuredDevices = activeSubscriptions.filter(row => row.channel === 'web_push' ? webPushConfigured : row.provider === 'apns' ? input.serverConfig?.apnsConfigured !== false : row.provider === 'fcm' ? input.serverConfig?.fcmConfigured !== false : false)
  const push: ChannelReadiness = {
    channel: 'push',
    enabled: settings.notify_push === true,
    deliverable: notificationsEnabled && configuredDevices.length > 0,
    missing: configuredDevices.length > 0
      ? null
      : activeSubscriptions.length > 0
        ? 'Push delivery for your registered device is not configured on the server'
      : !webPushConfigured
        ? 'Push is not configured on the server yet'
        : 'No device is registered — enable push on this device or install the mobile app',
  }

  const email: ChannelReadiness = {
    channel: 'email',
    enabled: settings.notify_email === true,
    deliverable: notificationsEnabled && input.emailProviderConnected,
    missing: input.emailProviderConnected
      ? null
      : 'Connect Google or Microsoft with mail permission in Settings → Integrations',
  }

  const smsState = evaluateSmsConsent(settings)
  const sms: ChannelReadiness = {
    channel: 'sms',
    enabled: settings.notify_sms === true,
    deliverable: notificationsEnabled && canSendSms(settings) && smsConfigured,
    missing: !smsConfigured
      ? 'SMS is not configured on the server yet'
      : smsState.canSend
        ? null
        // sms_disabled is the toggle itself, which `enabled` already reports;
        // as a deliverability blocker it would tell the user to flip the very
        // switch they are looking at.
        : smsState.reason === 'sms_disabled'
          ? null
          : SMS_BLOCK_MESSAGES[smsState.reason],
  }

  return [
    // In-app requires nothing: it is a row in the app the user already opens.
    { channel: 'in_app', enabled: notificationsEnabled, deliverable: notificationsEnabled, missing: null },
    push,
    email,
    sms,
  ]
}

/** Convenience for surfaces that only need "may I offer this channel". */
export function deliverableChannels(readiness: ChannelReadiness[]): NotificationChannel[] {
  return readiness.filter((entry) => entry.deliverable).map((entry) => entry.channel)
}
