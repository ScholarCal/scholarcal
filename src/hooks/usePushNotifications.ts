'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from '@/components/ui/use-toast'

type PermissionState = NotificationPermission | 'unsupported'

/**
 * Whether an existing subscription was created with the key we are about to use.
 *
 * `getSubscription()` returns whatever this service worker registered before,
 * possibly under a different VAPID key — after a key rotation, or a stale
 * registration from another deployment. Reusing it silently produces a
 * subscription the server cannot send to, and re-subscribing over it makes
 * Chrome throw `InvalidStateError`. Either way the toggle fails for a reason
 * the user cannot act on, so a mismatched subscription is discarded instead.
 */
function subscriptionMatchesKey(subscription: PushSubscription, applicationServerKey: Uint8Array): boolean {
  const existing = subscription.options?.applicationServerKey
  if (!existing) return false
  const current = new Uint8Array(existing as ArrayBuffer)
  if (current.length !== applicationServerKey.length) return false
  return current.every((byte, index) => byte === applicationServerKey[index])
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  return Uint8Array.from(rawData, (char) => char.charCodeAt(0))
}

export function usePushNotifications() {
  const [supported, setSupported] = useState(false)
  const [permission, setPermission] = useState<PermissionState>('unsupported')
  const [subscribed, setSubscribed] = useState(false)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    const canUsePush = typeof window !== 'undefined'
      && 'Notification' in window
      && 'serviceWorker' in navigator
      && 'PushManager' in window

    setSupported(canUsePush)
    if (!canUsePush) {
      setPermission('unsupported')
      setSubscribed(false)
      return
    }

    setPermission(Notification.permission)

    try {
      const response = await fetch('/api/notifications/subscriptions', {
        credentials: 'include',
      })
      if (!response.ok) {
        setSubscribed(false)
        return
      }

      const body = await response.json()
      const active = (body.data ?? []).some((row: any) => row.channel === 'web_push' && row.enabled !== false)
      setSubscribed(active)
    } catch {
      setSubscribed(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const enable = useCallback(async () => {
    if (!supported) {
      toast({
        title: 'Push unavailable',
        description: 'This browser does not support web push notifications.',
        variant: 'destructive',
      })
      return false
    }

    setLoading(true)
    try {
      const nextPermission = await Notification.requestPermission()
      setPermission(nextPermission)
      if (nextPermission !== 'granted') {
        toast({
          title: 'Push not enabled',
          description: nextPermission === 'denied'
            ? 'Browser notifications are blocked for ScholarCal.'
            : 'Permission was dismissed before push could be enabled.',
          variant: 'destructive',
        })
        return false
      }

      const registration = await navigator.serviceWorker.register('/push-sw.js')
      const configResponse = await fetch('/api/notifications/push/config', {
        credentials: 'include',
      })
      if (!configResponse.ok) {
        throw new Error('ScholarCal could not read its push configuration. Try again in a moment.')
      }

      const config = await configResponse.json()
      if (!config.publicKey) {
        // An operator problem, not a user one — say so rather than blaming the
        // browser. VAPID_PUBLIC_KEY is missing from this deployment.
        throw new Error('Push notifications are not configured on this server yet.')
      }

      const applicationServerKey = urlBase64ToUint8Array(config.publicKey)
      let subscription = await registration.pushManager.getSubscription()

      // A subscription left over from a different VAPID key is worse than none:
      // the server cannot deliver to it, and Chrome refuses to re-subscribe on
      // top of it.
      if (subscription && !subscriptionMatchesKey(subscription, applicationServerKey)) {
        await subscription.unsubscribe().catch(() => undefined)
        subscription = null
      }

      if (!subscription) {
        try {
          subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey,
          })
        } catch (error) {
          throw new Error(
            error instanceof Error && error.name === 'NotAllowedError'
              ? 'The browser refused the push subscription. Check that notifications are allowed for this site.'
              : `The browser could not create a push subscription${error instanceof Error ? `: ${error.message}` : ''}.`,
          )
        }
      }

      const subscriptionJson = subscription.toJSON()
      const saveResponse: Response = await fetch('/api/notifications/subscriptions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'web_push',
          provider: 'webpush',
          endpoint: subscription.endpoint,
          keys: subscriptionJson.keys,
          device_label: navigator.userAgent.slice(0, 120),
          enabled: true,
        }),
      })

      if (!saveResponse.ok) {
        const detail = await saveResponse.json().catch(() => null) as { error?: string } | null
        throw new Error(detail?.error
          ? `The push subscription could not be saved: ${detail.error}`
          : 'The push subscription could not be saved.')
      }

      // Only now, with a device actually registered. Writing this first left the
      // database claiming push was on while the switch still showed off.
      const settingsResponse = await fetch('/api/settings', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify_push: true }),
      }).catch(() => null)

      if (!settingsResponse?.ok) {
        throw new Error('This device was registered, but the push preference could not be saved.')
      }

      setSubscribed(true)
      toast({
        title: 'Push alerts enabled',
        description: 'This device will receive ScholarCal reminder notifications.',
      })
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to enable push notifications'
      toast({
        title: 'Push setup failed',
        description: message,
        variant: 'destructive',
      })
      return false
    } finally {
      setLoading(false)
    }
  }, [supported])

  return {
    supported,
    permission,
    subscribed,
    loading,
    enable,
    refresh,
  }
}
