import { canSendSms } from './smsConsent'
import type { NotificationChannel } from './channelPolicy'

export type ReminderChannel = NotificationChannel

export type ReminderChannelSettings = {
  notify_in_app?: boolean | null
  notify_email?: boolean | null
  notify_push?: boolean | null
  notify_sms?: boolean | null
  phone_number?: string | null
  phone_verified_at?: string | null
  sms_opt_out_at?: string | null
}

type PreferenceKey = 'notify_in_app' | 'notify_email' | 'notify_push' | 'notify_sms'

/**
 * Strategy object for one reminder delivery channel.
 *
 * Queue planning depends on this abstraction, not four conditionals. Adding a
 * channel therefore means adding one strategy object instead of editing every
 * caller that creates a reminder (Open/Closed + Dependency Inversion).
 */
export class ReminderNotificationChannel {
  constructor(
    public readonly id: ReminderChannel,
    public readonly label: string,
    private readonly preferenceKey: PreferenceKey,
  ) {}

  isEnabled(settings: ReminderChannelSettings): boolean {
    return settings.notify_in_app !== false && settings[this.preferenceKey] === true
  }
}

/** SMS has an additional consent/verification invariant beyond its toggle. */
export class SmsReminderNotificationChannel extends ReminderNotificationChannel {
  constructor() {
    super('sms', 'Text message', 'notify_sms')
  }

  override isEnabled(settings: ReminderChannelSettings): boolean {
    return settings.notify_in_app !== false && canSendSms(settings)
  }
}

export class ReminderChannelRegistry {
  private readonly byId: ReadonlyMap<ReminderChannel, ReminderNotificationChannel>

  constructor(private readonly channels: readonly ReminderNotificationChannel[]) {
    this.byId = new Map(channels.map((channel) => [channel.id, channel]))
  }

  all(): readonly ReminderNotificationChannel[] {
    return this.channels
  }

  get(id: ReminderChannel): ReminderNotificationChannel | null {
    return this.byId.get(id) ?? null
  }

  resolve(
    requested: ReminderChannel | undefined,
    settings: ReminderChannelSettings,
  ): ReminderChannel[] {
    const candidates = requested ? [this.get(requested)].filter(Boolean) : this.channels
    return candidates
      .filter((channel): channel is ReminderNotificationChannel => Boolean(channel))
      .filter((channel) => channel.isEnabled(settings))
      .map((channel) => channel.id)
  }
}

export const REMINDER_NOTIFICATION_CHANNELS = Object.freeze([
  new ReminderNotificationChannel('in_app', 'In-app', 'notify_in_app'),
  new ReminderNotificationChannel('push', 'Push notification', 'notify_push'),
  new ReminderNotificationChannel('email', 'Email', 'notify_email'),
  new SmsReminderNotificationChannel(),
])

export const reminderChannelRegistry = new ReminderChannelRegistry(
  REMINDER_NOTIFICATION_CHANNELS,
)
