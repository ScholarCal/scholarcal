import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Bell, Mail, Smartphone, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Settings } from "@/types/settings";
import { getNotificationPreferences, playNotificationSound, setNotificationPreferences, type NotificationSoundVariant } from "@/lib/notifications/preferences";
import { useEffect, useState } from "react";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { useNotificationChannels } from "@/hooks/useNotificationChannels";
import type { ChannelReadiness } from "@/lib/notifications/channelReadiness";
import {
  REMINDER_TIMING_OPTIONS,
  reminderTimingOptionFor,
} from "@/lib/notifications/reminderOptions";
import { SmsPhoneSettings } from "./SmsPhoneSettings";
import { describeTestNotificationResponse, type TestNotificationResponse } from "@/lib/notifications/testNotificationSummary";

/**
 * Says whether a channel would actually deliver.
 *
 * A toggle that is on but undeliverable is the failure mode this whole surface
 * exists to prevent — every silent reminder so far looked exactly like a
 * working one. Only shown when the channel is enabled: an off channel's unmet
 * prerequisite is noise, not a problem the user has yet.
 */
function ChannelHint({ readiness, enabled, fallback }: {
  readiness: ChannelReadiness | null;
  enabled: boolean;
  fallback?: string;
}) {
  if (enabled && readiness?.missing) {
    return <p className="text-xs text-amber-600 dark:text-amber-500">{readiness.missing}</p>;
  }
  if (enabled && readiness?.deliverable) {
    return <p className="text-xs text-emerald-600 dark:text-emerald-500">Ready — reminders will be delivered</p>;
  }
  return fallback ? <p className="text-xs text-muted-foreground">{fallback}</p> : null;
}

interface NotificationSettingsProps {
  settings: Settings;
  onUpdate: (settings: Partial<Settings>) => void;
  onSmsEnabledPersisted?: (enabled: boolean) => void;
}

export function NotificationSettings({ settings, onUpdate, onSmsEnabledPersisted }: NotificationSettingsProps) {
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [soundVariant, setSoundVariant] = useState<NotificationSoundVariant>('default');
  const {
    supported: pushSupported,
    enable: enablePush,
    loading: pushLoading,
    // Whether a device is actually registered. The preference alone is not the
    // truth: `notify_push` can be true with no subscription row, in which case
    // every push dead-letters as PUSH_PERMISSION_REQUIRED.
    subscribed: pushSubscribed,
    refresh: refreshPushState,
  } = usePushNotifications();
  const { readinessFor, refresh: refreshChannels } = useNotificationChannels();
  const [testPushSending, setTestPushSending] = useState(false);
  const [testPushResult, setTestPushResult] = useState<string | null>(null);

  // NTF-012: push a test to every registered device and say which ones work.
  const sendTestPush = async () => {
    setTestPushSending(true);
    setTestPushResult(null);
    try {
      const response = await fetch("/api/notifications/test", { method: "POST" });
      const body = await response.json().catch(() => null) as (TestNotificationResponse & { error?: string }) | null;
      if (!response.ok) {
        setTestPushResult(body?.error ?? "Could not send a test notification.");
      } else if (body) {
        setTestPushResult(describeTestNotificationResponse(body));
      }
      void refreshPushState();
    } catch {
      setTestPushResult("Could not reach ScholarCal. Check your connection.");
    } finally {
      setTestPushSending(false);
    }
  };

  useEffect(() => {
    const prefs = getNotificationPreferences();
    setSoundEnabled(prefs.soundEnabled);
    setSoundVariant(prefs.soundVariant);
  }, []);

  const updateSoundPrefs = (next: { soundEnabled?: boolean; soundVariant?: NotificationSoundVariant }) => {
    const updated = {
      soundEnabled: next.soundEnabled ?? soundEnabled,
      soundVariant: next.soundVariant ?? soundVariant,
    };
    setSoundEnabled(updated.soundEnabled);
    setSoundVariant(updated.soundVariant);
    setNotificationPreferences(updated);
  };

  // Ensure notifications object exists with default values
  const notifications = settings?.notifications || {
    enabled: false,
    channels: {
      email: false,
      push: false,
      sms: false
    },
    defaultTiming: REMINDER_TIMING_OPTIONS.map((option) => ({
      value: option.minutes,
      enabled: false,
    })),
    syncedEventReminders: true,
  };

  const handleNotificationUpdate = (updates: Partial<Settings['notifications']>) => {
    onUpdate({
      notifications: { ...notifications, ...updates }
    });
  };

  const handleChannelUpdate = async (channel: keyof Settings['notifications']['channels'], value: boolean) => {
    if (channel === 'push' && value && pushSupported) {
      const ok = await enablePush();
      // enablePush explains its own failure now, so the switch simply stays
      // where it was rather than moving and springing back.
      if (!ok) return;
      // Registering a device is exactly what changes push readiness, so re-ask
      // rather than leaving the hint claiming no device is registered.
      void refreshChannels();
      void refreshPushState();
    }

    handleNotificationUpdate({
      channels: {
        ...notifications.channels,
        [channel]: value
      }
    });
  };

  const handleTimingUpdate = (index: number, enabled: boolean) => {
    const newTiming = [...notifications.defaultTiming];
    newTiming[index] = { ...newTiming[index], enabled };
    handleNotificationUpdate({ defaultTiming: newTiming });
  };

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <Bell className="h-5 w-5" /> Notification Settings
        </h2>
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <Label>Enable Notifications</Label>
              <p className="text-sm text-muted-foreground">
                Receive notifications for upcoming events
              </p>
            </div>
            <Switch
              checked={notifications.enabled}
              onCheckedChange={(checked) => handleNotificationUpdate({ enabled: checked })}
            />
          </div>

          <div className="space-y-4 pt-4 border-t">
            <h3 className="font-medium">Notification Channels</h3>
            
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4" />
                  <div>
                    <Label>Email Notifications</Label>
                    <ChannelHint
                      readiness={readinessFor('email')}
                      enabled={notifications.enabled && notifications.channels.email}
                      fallback="Requires Gmail or Outlook connected in Integrations"
                    />
                  </div>
                </div>
                <Switch
                  checked={notifications.channels.email}
                  onCheckedChange={(checked) => handleChannelUpdate('email', checked)}
                  disabled={!notifications.enabled}
                />
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4" />
                  <div>
                    <Label>Push Notifications</Label>
                    {!pushSupported ? (
                      <p className="text-xs text-muted-foreground">Not supported in this browser</p>
                    ) : notifications.channels.push && !pushSubscribed ? (
                      /* The preference is on but this device is not registered,
                         so every push would dead-letter. Say so here rather than
                         letting it fail silently at send time. */
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        This device is not registered — turn the switch off and on to register it.
                      </p>
                    ) : (
                      <ChannelHint
                        readiness={readinessFor('push')}
                        enabled={notifications.enabled && notifications.channels.push}
                      />
                    )}
                  </div>
                </div>
                <Switch
                  checked={notifications.channels.push}
                  onCheckedChange={(checked) => { void handleChannelUpdate('push', checked); }}
                  disabled={!notifications.enabled || pushLoading || !pushSupported}
                />
              </div>

              <div className="flex items-center justify-between gap-3 pl-6">
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {testPushResult ?? "Send a test push to every device registered to your account."}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void sendTestPush()}
                  disabled={testPushSending}
                >
                  {testPushSending ? "Sending…" : "Send test notification"}
                </Button>
              </div>

              <SmsPhoneSettings
                notificationsEnabled={notifications.enabled}
                smsEnabled={notifications.channels.sms}
                onSmsPreferenceChange={(checked) => { void handleChannelUpdate('sms', checked) }}
                onSmsEnabledPersisted={onSmsEnabledPersisted}
                onPhoneStatusChanged={() => { void refreshChannels() }}
              />
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t">
            <h3 className="font-medium flex items-center gap-2"><Volume2 className="h-4 w-4" /> Notification Sound</h3>

            <div className="flex items-center justify-between">
              <div>
                <Label>Play Notification Sound</Label>
                <p className="text-sm text-muted-foreground">Play a chime when new in-app notifications arrive.</p>
              </div>
              <Switch
                checked={soundEnabled}
                onCheckedChange={(checked) => updateSoundPrefs({ soundEnabled: checked })}
                disabled={!notifications.enabled}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <Label>Sound Type</Label>
              <select
                value={soundVariant}
                onChange={(e) => updateSoundPrefs({ soundVariant: e.target.value as NotificationSoundVariant })}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                disabled={!notifications.enabled || !soundEnabled}
              >
                <option value="default">Default</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void playNotificationSound(soundVariant)}
                disabled={!notifications.enabled || !soundEnabled}
              >
                Test sound
              </Button>
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <h2 className="text-lg font-semibold mb-1">Default Reminder Times</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Used for new events you create, and — when the switch below is on — for events
          synced in from Google, Outlook, Apple, or Canvas. Each selected time is sent
          through every enabled channel above. All-day events are reminded the evening
          before and again that morning.
        </p>
        <div className="space-y-4">
          {notifications.defaultTiming.map((timing, index) => (
            <div key={timing.value} className="flex items-center justify-between">
              <Label>
                {reminderTimingOptionFor(timing.value)?.label
                  ?? `${timing.value} minutes before event`}
              </Label>
              <Switch
                checked={timing.enabled}
                onCheckedChange={(checked) => handleTimingUpdate(index, checked)}
                disabled={!notifications.enabled}
              />
            </div>
          ))}

          <div className="flex items-center justify-between border-t pt-4">
            <div className="pr-4">
              <Label>Remind me about synced calendar events</Label>
              <p className="mt-1 text-sm text-muted-foreground">
                Keep using Google, Outlook, or Apple and let ScholarCal do the reminding.
                Turn this off if you already get notifications from those apps.
              </p>
            </div>
            <Switch
              checked={notifications.syncedEventReminders}
              onCheckedChange={(checked) =>
                handleNotificationUpdate({ syncedEventReminders: checked })
              }
              disabled={!notifications.enabled}
            />
          </div>
        </div>
      </Card>
    </div>
  );
}
