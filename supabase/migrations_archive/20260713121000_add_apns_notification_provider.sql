-- Add direct Apple Push Notification service delivery alongside web push and FCM.
ALTER TABLE notification_subscriptions
  DROP CONSTRAINT IF EXISTS notification_subscriptions_provider_check;

ALTER TABLE notification_subscriptions
  ADD CONSTRAINT notification_subscriptions_provider_check
  CHECK (provider IN ('webpush', 'apns', 'fcm', 'onesignal'));
