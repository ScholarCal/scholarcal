'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ChannelReadiness } from '@/lib/notifications/channelReadiness'

/**
 * Per-channel readiness, shared by every surface that offers a reminder
 * channel. One fetch, one shape, one place to change when a channel is added.
 *
 * Fails open to in-app only. A screen that cannot reach the readiness endpoint
 * should offer the channel that always works rather than offering everything
 * and queueing reminders that go nowhere.
 */

const IN_APP_ONLY: ChannelReadiness[] = [
  { channel: 'in_app', enabled: true, deliverable: true, missing: null },
]

export function useNotificationChannels() {
  const [channels, setChannels] = useState<ChannelReadiness[]>(IN_APP_ONLY)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/notifications/channels', { credentials: 'include' })
      if (!response.ok) throw new Error('unavailable')
      const body = await response.json()
      setChannels(Array.isArray(body.channels) && body.channels.length ? body.channels : IN_APP_ONLY)
    } catch {
      setChannels(IN_APP_ONLY)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  return {
    channels,
    loading,
    refresh,
    /** Channels a picker may offer: deliverable today. */
    available: channels.filter((entry) => entry.deliverable).map((entry) => entry.channel),
    readinessFor: (channel: string) => channels.find((entry) => entry.channel === channel) ?? null,
  }
}
