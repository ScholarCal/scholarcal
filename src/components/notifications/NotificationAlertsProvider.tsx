'use client'

import { useEffect, useRef } from 'react'
import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/hooks/use-toast'
import { useAuth } from '@/providers/AuthProvider'
import {
  getFreshInAppNotifications,
  getNotificationIndex,
  getNotificationSoundVariant,
  type InAppNotification,
} from '@/lib/notifications/inApp'
import { inAppNotificationsFeed, resetNotificationFeeds } from '@/lib/notifications/notificationFeeds'
import { foregroundNotificationsMuted, getNotificationPreferences, playNotificationSound, type NotificationSoundVariant } from '@/lib/notifications/preferences'

export function NotificationAlertsProvider() {
  const { user, loading } = useAuth()
  const hasInitializedRef = useRef(false)
  const previousNotificationsRef = useRef<Map<string, InAppNotification>>(new Map())
  const previousUserIdRef = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    previousNotificationsRef.current = new Map()
    hasInitializedRef.current = false
    const userId = user?.id ?? null
    // Cached feeds belong to the previous account; never show them to the next one.
    if (previousUserIdRef.current !== undefined && previousUserIdRef.current !== userId) resetNotificationFeeds()
    previousUserIdRef.current = userId
  }, [user?.id])

  useEffect(() => {
    if (loading || !user) return

    let cancelled = false

    const maybePlaySound = async (incomingVariant: NotificationSoundVariant) => {
      const prefs = getNotificationPreferences()
      if (!prefs.soundEnabled) return
      const effectiveVariant = prefs.soundVariant ?? incomingVariant
      await playNotificationSound(effectiveVariant)
    }

    // The shared feed owns the timer, hidden-tab pause, and dedupe; it only
    // calls back when the notification list actually changed.
    const unsubscribe = inAppNotificationsFeed().subscribe(({ data: notifications }) => {
      if (!notifications || cancelled) return

      if (!hasInitializedRef.current) {
        previousNotificationsRef.current = getNotificationIndex(notifications)
        hasInitializedRef.current = true
        return
      }

      const freshNotifications = getFreshInAppNotifications(previousNotificationsRef.current, notifications)
      previousNotificationsRef.current = getNotificationIndex(notifications)

      if (!freshNotifications.length || foregroundNotificationsMuted()) return

      if (freshNotifications.length === 1) {
        const [notification] = freshNotifications
        toast({
          title: notification.title,
          description: notification.body,
          action: <ToastAction altText="Open notifications" onClick={() => window.dispatchEvent(new Event('scholarcal:open-notifications'))}>View</ToastAction>,
        })
      } else {
        toast({
          title: `${freshNotifications.length} new notifications`,
          description: freshNotifications[0]?.title ?? 'New reminders are waiting in your calendar.',
          action: <ToastAction altText="Open notifications" onClick={() => window.dispatchEvent(new Event('scholarcal:open-notifications'))}>View</ToastAction>,
        })
      }

      const variant: NotificationSoundVariant = freshNotifications.some((notification) => getNotificationSoundVariant(notification) === 'urgent')
        ? 'urgent'
        : 'default'

      // Sound is best effort; the bell remains the durable notification surface.
      void maybePlaySound(variant).catch(() => {})
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [loading, user?.id])

  return null
}
